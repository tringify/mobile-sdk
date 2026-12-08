#if canImport(UIKit) && canImport(WebKit)
import UIKit
import WebKit

/// What the web view needs from the screen showing it.
@MainActor
protocol CheckoutHostScreen: AnyObject {
    func openInBrowser(_ url: URL)
    func showPopup(_ webView: WKWebView)
    func closePopup(_ webView: WKWebView)
    func hostStateChanged()
}

/// Owns the checkout web view: loads the sheet URL, listens to the bridge and
/// applies the navigation policy. A preloaded host waits here without a screen.
@MainActor
final class CheckoutWebViewHost: NSObject, WKNavigationDelegate, WKUIDelegate {
    let checkoutURL: URL
    let webView: WKWebView
    let createdAt = Date()
    var configuration: TringifyCheckoutConfiguration
    weak var screen: CheckoutHostScreen?

    private(set) var lastPage: CheckoutPage?
    private(set) var isCompleted = false
    private(set) var hasLoaded = false
    private(set) var didFailToLoad = false
    private(set) var popups: [WKWebView] = []
    private var completedOrders = Set<String>()
    private var pending: [TringifyCheckoutEvent] = []
    private var sink: ((TringifyCheckoutEvent) -> Void)?
    private var tornDown = false

    init(checkoutURL: URL, configuration: TringifyCheckoutConfiguration) {
        self.checkoutURL = checkoutURL
        self.configuration = configuration
        let web = WKWebViewConfiguration()
        // Since iOS 15 every web view shares one process pool; the default
        // data store keeps the checkout's cookies between the preload and the sheet.
        web.websiteDataStore = .default()
        web.preferences.javaScriptCanOpenWindowsAutomatically = true
        web.allowsInlineMediaPlayback = true
        webView = WKWebView(frame: .zero, configuration: web)
        super.init()
        webView.configuration.userContentController.add(MessageProxy(self), name: CheckoutKitBridge.messageHandlerName)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsLinkPreview = false
        webView.load(URLRequest(url: CheckoutURLs.sheetURL(for: checkoutURL)))
    }

    func isReusable(for url: URL, lifetime: TimeInterval) -> Bool {
        url == checkoutURL && !tornDown && !didFailToLoad && !isCompleted
            && Date().timeIntervalSince(createdAt) < lifetime
    }

    /// Starts delivering events, first the ones that arrived while preloading.
    func attach(_ handler: @escaping (TringifyCheckoutEvent) -> Void) {
        sink = handler
        let queued = pending
        pending = []
        queued.forEach(handler)
    }

    var shouldConfirmDismiss: Bool {
        guard configuration.confirmDismiss, !isCompleted else { return false }
        if !popups.isEmpty { return true }
        guard let page = lastPage else { return false }
        return page == .checkout || page == .paymentLink || page == .paymentStatus
    }

    func tearDown() {
        guard !tornDown else { return }
        tornDown = true
        sink = nil
        pending = []
        screen = nil
        for popup in popups {
            popup.stopLoading()
            popup.navigationDelegate = nil
            popup.uiDelegate = nil
        }
        popups = []
        webView.stopLoading()
        webView.configuration.userContentController.removeScriptMessageHandler(forName: CheckoutKitBridge.messageHandlerName)
        webView.navigationDelegate = nil
        webView.uiDelegate = nil
        webView.removeFromSuperview()
    }

    func popupClosed(_ popup: WKWebView) {
        guard let index = popups.firstIndex(where: { $0 === popup }) else { return }
        popups.remove(at: index)
        popup.stopLoading()
        popup.navigationDelegate = nil
        popup.uiDelegate = nil
        screen?.hostStateChanged()
    }

    // MARK: Bridge

    fileprivate func receive(_ message: WKScriptMessage) {
        guard !tornDown,
              message.name == CheckoutKitBridge.messageHandlerName,
              message.webView === webView,
              message.frameInfo.isMainFrame,
              isCheckoutOrigin(message.frameInfo.securityOrigin),
              let event = CheckoutMessage.event(from: message.body) else { return }
        switch event {
        case .loaded(let page):
            lastPage = page
        case .completed(let order):
            guard completedOrders.insert(order.orderID).inserted else { return }
            isCompleted = true
        default:
            break
        }
        emit(event)
    }

    private func emit(_ event: TringifyCheckoutEvent) {
        guard !tornDown else { return }
        if let sink {
            sink(event)
        } else if pending.count < 32 {
            pending.append(event)
        }
        screen?.hostStateChanged()
    }

    private func isCheckoutOrigin(_ origin: WKSecurityOrigin) -> Bool {
        origin.protocol.lowercased() == "https"
            && origin.host.lowercased() == checkoutURL.host?.lowercased()
            && CheckoutURLs.effectivePort(origin.port) == CheckoutURLs.effectivePort(checkoutURL.port)
            && checkoutURL.scheme?.lowercased() == "https"
    }

    private func isTrusted(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https" else { return false }
        return CheckoutURLs.sameOrigin(url, as: checkoutURL) || configuration.gateways.contains(url.host)
    }

    private static let inPageSchemes: Set<String> = ["about", "data", "blob", "javascript"]

    /// Hands a payment app link (upi:, tez:, phonepe:, …) to the system.
    private func openExternally(_ url: URL) {
        UIApplication.shared.open(url, options: [:]) { [weak self] opened in
            if !opened { self?.emit(.error(.appNotInstalled(url))) }
        }
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        decisionHandler(policy(for: navigationAction))
    }

    private func policy(for action: WKNavigationAction) -> WKNavigationActionPolicy {
        guard let url = action.request.url, let scheme = url.scheme?.lowercased() else { return .allow }
        if Self.inPageSchemes.contains(scheme) { return .allow }
        guard scheme == "https" || scheme == "http" else {
            openExternally(url)
            return .cancel
        }
        // A new window (target="_blank", window.open) is decided in createWebViewWith;
        // frames (gateway widgets, 3-D Secure iframes) load where the page puts them.
        guard let frame = action.targetFrame, frame.isMainFrame else { return .allow }
        if isTrusted(url) { return .allow }
        if action.navigationType == .linkActivated || scheme == "http" {
            screen?.openInBrowser(url)
            return .cancel
        }
        // Redirects and form posts to 3-D Secure / bank pages, whose hosts cannot be listed.
        return .allow
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
        if webView === self.webView, navigationResponse.isForMainFrame,
           let response = navigationResponse.response as? HTTPURLResponse, response.statusCode >= 400,
           let url = response.url, CheckoutURLs.sameOrigin(url, as: checkoutURL), url.path.hasPrefix("/cart/handoff") {
            // The hand-off has no bridge, so its error is reported here.
            emit(.error(.pageError(code: "page_error", status: response.statusCode)))
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === self.webView, !hasLoaded else { return }
        hasLoaded = true
        screen?.hostStateChanged()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(webView, error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(webView, error)
    }

    private func failed(_ webView: WKWebView, _ error: Error) {
        guard webView === self.webView else { return }
        let nsError = error as NSError
        // Cancelled loads and loads this policy stopped (handed to Safari or an app) are not failures.
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled { return }
        // WebKitErrorFrameLoadInterruptedByPolicyChange.
        if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 { return }
        if !hasLoaded { didFailToLoad = true }
        emit(.error(.network(code: nsError.code, description: nsError.localizedDescription)))
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // MARK: WKUIDelegate

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, let scheme = url.scheme?.lowercased(), !scheme.isEmpty,
           !Self.inPageSchemes.contains(scheme) {
            if scheme != "https" && scheme != "http" {
                openExternally(url)
                return nil
            }
            if !isTrusted(url) {
                screen?.openInBrowser(url)
                return nil
            }
        }
        // Gateway and same-origin windows (or a blank one the page fills) open inside the sheet.
        guard let screen, !tornDown else { return nil }
        let popup = WKWebView(frame: .zero, configuration: configuration)
        popup.navigationDelegate = self
        popup.uiDelegate = self
        popup.allowsLinkPreview = false
        popups.append(popup)
        screen.showPopup(popup)
        return popup
    }

    func webViewDidClose(_ webView: WKWebView) {
        guard webView !== self.webView, popups.contains(where: { $0 === webView }) else { return }
        screen?.closePopup(webView)
        popupClosed(webView)
    }
}

/// Holds the host weakly, so the web view's content controller does not keep it alive.
private final class MessageProxy: NSObject, WKScriptMessageHandler {
    weak var host: CheckoutWebViewHost?

    init(_ host: CheckoutWebViewHost) {
        self.host = host
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated {
            host?.receive(message)
        }
    }
}
#endif
