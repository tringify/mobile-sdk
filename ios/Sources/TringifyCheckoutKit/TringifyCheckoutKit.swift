#if canImport(UIKit) && canImport(WebKit)
import UIKit
import WebKit

/// Preloading and one-call presentation.
///
///     TringifyCheckoutKit.preload(checkoutURL: url)   // while the shopper is still on the cart
///     TringifyCheckoutKit.present(checkoutURL: url, from: self, delegate: self)
@MainActor
public enum TringifyCheckoutKit {
    private static var preloaded: CheckoutWebViewHost?

    /// Loads the checkout in a hidden web view. Presenting the same URL within
    /// `configuration.preloadLifetime` shows it at once; another URL replaces it.
    public static func preload(checkoutURL: URL, configuration: TringifyCheckoutConfiguration = TringifyCheckoutConfiguration()) {
        if let current = preloaded, current.isReusable(for: checkoutURL, lifetime: configuration.preloadLifetime) {
            return
        }
        invalidate()
        preloaded = CheckoutWebViewHost(checkoutURL: checkoutURL, configuration: configuration)
    }

    /// Drops the preloaded checkout (for example when the cart changes).
    public static func invalidate() {
        preloaded?.tearDown()
        preloaded = nil
    }

    /// Creates a sheet, presents it and returns it.
    @discardableResult
    public static func present(checkoutURL: URL,
                               from presenter: UIViewController,
                               configuration: TringifyCheckoutConfiguration = TringifyCheckoutConfiguration(),
                               delegate: TringifyCheckoutDelegate? = nil,
                               onEvent: ((TringifyCheckoutEvent) -> Void)? = nil) -> TringifyCheckoutSheet {
        let sheet = TringifyCheckoutSheet(checkoutURL: checkoutURL, configuration: configuration)
        sheet.delegate = delegate
        sheet.onEvent = onEvent
        sheet.present(from: presenter)
        return sheet
    }

    /// The preloaded host when it fits, otherwise a new one (the old preload is dropped).
    static func takeHost(for url: URL, configuration: TringifyCheckoutConfiguration) -> CheckoutWebViewHost {
        if let current = preloaded, current.isReusable(for: url, lifetime: configuration.preloadLifetime) {
            preloaded = nil
            return current
        }
        invalidate()
        return CheckoutWebViewHost(checkoutURL: url, configuration: configuration)
    }
}
#endif
