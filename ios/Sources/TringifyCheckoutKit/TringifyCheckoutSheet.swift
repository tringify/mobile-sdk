#if canImport(UIKit) && canImport(WebKit)
import SafariServices
import UIKit
import WebKit

/// Receives a checkout sheet's lifecycle. Every method has an empty default.
@MainActor
public protocol TringifyCheckoutDelegate: AnyObject {
    func checkoutSheet(_ sheet: TringifyCheckoutSheet, didLoad page: CheckoutPage)
    func checkoutSheet(_ sheet: TringifyCheckoutSheet, didComplete event: CheckoutCompletedEvent)
    /// Dismissed before the order was placed.
    func checkoutSheetDidCancel(_ sheet: TringifyCheckoutSheet)
    func checkoutSheet(_ sheet: TringifyCheckoutSheet, didFail error: CheckoutError)
    func checkoutSheet(_ sheet: TringifyCheckoutSheet, didReceivePixelEvent type: String, eventID: String)
    /// The shopper left the confirmation or order status page; the sheet is closing.
    func checkoutSheet(_ sheet: TringifyCheckoutSheet, didExit action: CheckoutExitAction, orderID: String?)
}

public extension TringifyCheckoutDelegate {
    func checkoutSheet(_ sheet: TringifyCheckoutSheet, didLoad page: CheckoutPage) {}
    func checkoutSheet(_ sheet: TringifyCheckoutSheet, didComplete event: CheckoutCompletedEvent) {}
    func checkoutSheetDidCancel(_ sheet: TringifyCheckoutSheet) {}
    func checkoutSheet(_ sheet: TringifyCheckoutSheet, didFail error: CheckoutError) {}
    func checkoutSheet(_ sheet: TringifyCheckoutSheet, didReceivePixelEvent type: String, eventID: String) {}
    func checkoutSheet(_ sheet: TringifyCheckoutSheet, didExit action: CheckoutExitAction, orderID: String?) {}
}

/// Hosted checkout full screen (title and close button).
///
///     let sheet = TringifyCheckoutSheet(checkoutURL: url)
///     sheet.onCompleted = { order in showThankYou(order.orderNumber) }
///     sheet.present(from: self)
///
/// The sheet keeps itself alive while it is on screen. It stays open on the
/// confirmation page after `onCompleted`; call `dismiss()` to close it sooner.
@MainActor
public final class TringifyCheckoutSheet: NSObject, UIAdaptivePresentationControllerDelegate {
    public let checkoutURL: URL
    public var configuration: TringifyCheckoutConfiguration
    public weak var delegate: TringifyCheckoutDelegate?

    public var onLoaded: ((CheckoutPage) -> Void)?
    public var onCompleted: ((CheckoutCompletedEvent) -> Void)?
    public var onCancelled: (() -> Void)?
    public var onError: ((CheckoutError) -> Void)?
    public var onPixelEvent: ((_ type: String, _ eventID: String) -> Void)?
    /// The shopper left the confirmation or order status page; the sheet is closing.
    public var onExit: ((_ action: CheckoutExitAction, _ orderID: String?) -> Void)?
    /// Every event, after the specific callbacks.
    public var onEvent: ((TringifyCheckoutEvent) -> Void)?

    public private(set) var isPresented = false
    /// Called once the sheet is gone, whatever closed it.
    var didFinish: (() -> Void)?

    private var navigation: UINavigationController?
    private var host: CheckoutWebViewHost?
    private var finished = false
    private var keepAlive: TringifyCheckoutSheet?

    public init(checkoutURL: URL, configuration: TringifyCheckoutConfiguration = TringifyCheckoutConfiguration()) {
        self.checkoutURL = checkoutURL
        self.configuration = configuration
        super.init()
    }

    /// Presents the sheet once. A preloaded web view for the same URL is reused.
    public func present(from presenter: UIViewController, animated: Bool = true, completion: (() -> Void)? = nil) {
        guard navigation == nil, !finished else { return }
        let host = TringifyCheckoutKit.takeHost(for: checkoutURL, configuration: configuration)
        host.configuration = configuration
        let screen = CheckoutViewController(host: host, sheet: self)
        host.screen = screen

        let navigation = UINavigationController(rootViewController: screen)
        // Full screen: checkout is the shopper's whole task, closed with the close button.
        navigation.modalPresentationStyle = .fullScreen
        navigation.overrideUserInterfaceStyle = configuration.interfaceStyle
        if let tint = configuration.tintColor {
            navigation.view.tintColor = tint
            navigation.navigationBar.tintColor = tint
        }
        navigation.presentationController?.delegate = self

        self.navigation = navigation
        self.host = host
        keepAlive = self
        isPresented = true
        host.attach { [weak self] event in self?.deliver(event) }
        updateModal()
        Self.topmost(from: presenter).present(navigation, animated: animated, completion: completion)
    }

    /// Closes the sheet without asking. Reports `cancelled` unless the order was placed.
    public func dismiss(animated: Bool = true, completion: (() -> Void)? = nil) {
        guard let navigation, let presenting = navigation.presentingViewController else {
            finish()
            completion?()
            return
        }
        presenting.dismiss(animated: animated) { [weak self] in
            self?.finish()
            completion?()
        }
    }

    // MARK: Closing

    func requestClose(from item: UIBarButtonItem?) {
        guard let host, host.shouldConfirmDismiss else {
            dismiss()
            return
        }
        confirmLeaving(from: item)
    }

    private func confirmLeaving(from item: UIBarButtonItem?) {
        guard let navigation else { return }
        let text = configuration.leaveConfirmation
        let alert = UIAlertController(title: text.title, message: text.message, preferredStyle: .actionSheet)
        alert.addAction(UIAlertAction(title: text.leave, style: .destructive) { [weak self] _ in
            self?.dismiss()
        })
        alert.addAction(UIAlertAction(title: text.stay, style: .cancel))
        if let popover = alert.popoverPresentationController {
            if let item {
                popover.barButtonItem = item
            } else {
                popover.sourceView = navigation.view
                popover.sourceRect = CGRect(x: navigation.view.bounds.midX, y: navigation.view.bounds.minY + 44, width: 1, height: 1)
            }
        }
        Self.topmost(from: navigation).present(alert, animated: true)
    }

    func updateModal() {
        navigation?.isModalInPresentation = host?.shouldConfirmDismiss ?? false
    }

    public func presentationControllerDidAttemptToDismiss(_ presentationController: UIPresentationController) {
        confirmLeaving(from: nil)
    }

    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish()
    }

    private func finish() {
        guard !finished else { return }
        finished = true
        isPresented = false
        let completed = host?.isCompleted ?? false
        if !completed { deliver(.cancelled) }
        host?.tearDown()
        host = nil
        navigation = nil
        didFinish?()
        didFinish = nil
        keepAlive = nil
    }

    // MARK: Events

    private func deliver(_ event: TringifyCheckoutEvent) {
        switch event {
        case .loaded(let page):
            delegate?.checkoutSheet(self, didLoad: page)
            onLoaded?(page)
        case .completed(let order):
            updateModal()
            delegate?.checkoutSheet(self, didComplete: order)
            onCompleted?(order)
        case .cancelled:
            delegate?.checkoutSheetDidCancel(self)
            onCancelled?()
        case .error(let error):
            delegate?.checkoutSheet(self, didFail: error)
            onError?(error)
        case .pixel(let type, let eventID):
            delegate?.checkoutSheet(self, didReceivePixelEvent: type, eventID: eventID)
            onPixelEvent?(type, eventID)
        case .exit(let action, let orderID):
            delegate?.checkoutSheet(self, didExit: action, orderID: orderID)
            onExit?(action, orderID)
        }
        onEvent?(event)
        if case .exit = event { dismiss() }
    }

    static func topmost(from controller: UIViewController) -> UIViewController {
        var top = controller
        while let presented = top.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        return top
    }
}

/// The sheet's root screen: the checkout web view under a title and a close button.
@MainActor
final class CheckoutViewController: UIViewController, CheckoutHostScreen {
    let host: CheckoutWebViewHost
    private weak var sheet: TringifyCheckoutSheet?
    private let spinner = UIActivityIndicatorView(style: .medium)
    private lazy var closeItem: UIBarButtonItem = {
        let item = UIBarButtonItem(image: UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)),
                                   style: .plain, target: self, action: #selector(closeTapped))
        item.accessibilityLabel = NSLocalizedString("Close", comment: "Closes checkout")
        if #available(iOS 26.0, *) { item.hidesSharedBackground = true }
        return item
    }()
    private var pageColorObservation: NSKeyValueObservation?

    init(host: CheckoutWebViewHost, sheet: TringifyCheckoutSheet) {
        self.host = host
        self.sheet = sheet
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        navigationItem.title = host.configuration.title
        navigationItem.rightBarButtonItem = closeItem
        CheckoutViewController.embed(host.webView, in: view)
        // With the automatic color scheme the bar takes the checkout page's own
        // background (and light or dark text to suit it), so the screen reads
        // as one page; the strip under the home indicator takes it too.
        applyPageColor(host.webView.underPageBackgroundColor)
        pageColorObservation = host.webView.observe(\.underPageBackgroundColor, options: [.new]) { [weak self] webView, _ in
            MainActor.assumeIsolated { self?.applyPageColor(webView.underPageBackgroundColor) }
        }
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.hidesWhenStopped = true
        view.addSubview(spinner)
        NSLayoutConstraint.activate([
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])
        hostStateChanged()
    }

    static func embed(_ webView: WKWebView, in view: UIView) {
        webView.removeFromSuperview()
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            // Above the home indicator: the page's bottom-pinned Pay button
            // stays whole and tappable.
            webView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
        ])
    }

    private func applyPageColor(_ color: UIColor?) {
        guard host.configuration.colorScheme == .automatic, let color, let nav = navigationController else { return }
        var white: CGFloat = 0, alpha: CGFloat = 0
        color.resolvedColor(with: traitCollection).getWhite(&white, alpha: &alpha)
        let style: UIUserInterfaceStyle = white > 0.5 ? .light : .dark
        nav.overrideUserInterfaceStyle = style
        view.backgroundColor = color
        let appearance = UINavigationBarAppearance()
        appearance.configureWithOpaqueBackground()
        appearance.backgroundColor = color
        appearance.shadowColor = (style == .light ? UIColor.black : UIColor.white).withAlphaComponent(0.08)
        appearance.titleTextAttributes = [.font: UIFont.systemFont(ofSize: 16, weight: .semibold)]
        nav.navigationBar.standardAppearance = appearance
        nav.navigationBar.scrollEdgeAppearance = appearance
        nav.navigationBar.compactAppearance = appearance
    }

    @objc private func closeTapped() {
        sheet?.requestClose(from: closeItem)
    }

    func requestClose(from item: UIBarButtonItem) {
        sheet?.requestClose(from: item)
    }

    // MARK: CheckoutHostScreen

    func hostStateChanged() {
        if host.hasLoaded || host.didFailToLoad {
            spinner.stopAnimating()
        } else {
            spinner.startAnimating()
        }
        sheet?.updateModal()
    }

    func openInBrowser(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" else { return }
        let safari = SFSafariViewController(url: url)
        safari.preferredControlTintColor = host.configuration.tintColor
        safari.overrideUserInterfaceStyle = host.configuration.interfaceStyle
        TringifyCheckoutSheet.topmost(from: navigationController ?? self).present(safari, animated: true)
    }

    func showPopup(_ webView: WKWebView) {
        navigationController?.pushViewController(PopupViewController(webView: webView, host: host, root: self), animated: true)
        sheet?.updateModal()
    }

    func closePopup(_ webView: WKWebView) {
        guard let navigation = navigationController,
              let index = navigation.viewControllers.firstIndex(where: { ($0 as? PopupViewController)?.webView === webView }),
              index > 0 else { return }
        navigation.popToViewController(navigation.viewControllers[index - 1], animated: true)
    }
}

/// A gateway or same-origin window (`window.open`, `target="_blank"`) pushed inside the sheet.
@MainActor
final class PopupViewController: UIViewController {
    let webView: WKWebView
    private let host: CheckoutWebViewHost
    private weak var root: CheckoutViewController?
    private lazy var closeItem = UIBarButtonItem(barButtonSystemItem: .close, target: self, action: #selector(closeTapped))

    init(webView: WKWebView, host: CheckoutWebViewHost, root: CheckoutViewController) {
        self.webView = webView
        self.host = host
        self.root = root
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        navigationItem.title = host.configuration.title
        navigationItem.rightBarButtonItem = closeItem
        CheckoutViewController.embed(webView, in: view)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isMovingFromParent {
            host.popupClosed(webView)
        }
    }

    @objc private func closeTapped() {
        root?.requestClose(from: closeItem)
    }
}
#endif
