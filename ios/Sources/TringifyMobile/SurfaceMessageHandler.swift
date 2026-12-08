#if canImport(WebKit)
import Foundation
import WebKit

/// Receives an app surface's results in a WKWebView. The surface host posts
/// to `window.webkit.messageHandlers.tringifySurface`; line artifacts go to
/// the cart (`cart.add_lines`) or a checkout session (`checkout.buy_now`).
///
///     let handler = SurfaceMessageHandler(client: client)
///     handler.onCheckoutURL = { url in present(SFSafariViewController(url: url), animated: true) }
///     handler.install(in: configuration)  // before creating the WKWebView
///     webView.load(URLRequest(url: try await client.createSurfaceLaunch(…)))
@MainActor
public final class SurfaceMessageHandler: NSObject, WKScriptMessageHandler {
    public static let name = "tringifySurface"
    public static let surfaceProtocol = "tringify-surface-host/1"

    private let client: TringifyClient
    /// The lines were added to the cart.
    public var onCartChanged: ((Cart) -> Void)?
    /// Buy now: open the URL in an in-app browser.
    public var onCheckoutURL: ((URL) -> Void)?
    /// resize, presentation, toast, navigate, empty, scroll-into-view, with their data.
    public var onEvent: ((String, [String: JSONValue]) -> Void)?
    public var onError: ((Error) -> Void)?
    public weak var webView: WKWebView?

    public init(client: TringifyClient) {
        self.client = client
    }

    /// Adds the handler to a configuration (through a weak proxy, so the
    /// web view does not keep this object alive).
    public func install(in configuration: WKWebViewConfiguration) {
        configuration.userContentController.add(WeakProxy(self), name: Self.name)
    }

    public func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == Self.name,
              let body = message.body as? [String: Any],
              body["protocol"] as? String == Self.surfaceProtocol,
              let kind = body["__tf"] as? String else { return }
        if kind == "surface-host:event", let type = body["type"] as? String {
            var data: [String: JSONValue] = [:]
            if case .object(let object)? = JSONValue(any: body["data"]) { data = object }
            onEvent?(type, data)
            return
        }
        guard kind == "surface-host:line-artifacts", let list = body["line_artifacts"] as? [[String: Any]] else { return }
        let artifacts = list.compactMap(Self.artifact)
        guard artifacts.count == list.count, !artifacts.isEmpty else { return }
        let lines = artifacts.map {
            CartItemInput(productID: $0.productID, variantID: $0.variantID, quantity: $0.quantity, lineArtifact: $0.token)
        }
        let buyNow = body["action"] as? String == "checkout.buy_now"
        Task { [client] in
            do {
                if buyNow {
                    let checkout = try await client.createCheckoutSession(lines: lines)
                    if let raw = checkout.checkoutURL, let url = URL(string: raw) { self.onCheckoutURL?(url) }
                } else {
                    let cart = try await client.addToCart(lines)
                    self.send(["__tf": "surface-host:cart-changed"])
                    self.onCartChanged?(cart)
                }
            } catch {
                self.onError?(error)
            }
        }
    }

    /// Sends a command to the app: `["__tf": "surface-host:context", "context": ["variant_id": 123]]`,
    /// `surface-host:cart-changed` or `surface-host:presentation-cancel`.
    public func send(_ command: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: command),
              let json = String(data: data, encoding: .utf8) else { return }
        webView?.evaluateJavaScript("window.tringifySurfaceHost&&window.tringifySurfaceHost.send(\(json));true;")
    }

    static func artifact(_ raw: [String: Any]) -> LineArtifact? {
        guard let token = raw["token"] as? String, !token.isEmpty,
              let product = (raw["product_id"] as? NSNumber)?.int64Value, product > 0,
              let quantity = (raw["quantity"] as? NSNumber)?.intValue, quantity > 0 else { return nil }
        let variant = (raw["variant_id"] as? NSNumber)?.int64Value
        let properties = (raw["properties"] as? [String: Any])?.compactMapValues { $0 as? String } ?? [:]
        return LineArtifact(token: token, productID: product, variantID: (variant ?? 0) > 0 ? variant : nil,
                            quantity: quantity, properties: properties)
    }
}

private final class WeakProxy: NSObject, WKScriptMessageHandler {
    weak var target: SurfaceMessageHandler?

    init(_ target: SurfaceMessageHandler) {
        self.target = target
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated {
            target?.userContentController(controller, didReceive: message)
        }
    }
}
#endif
