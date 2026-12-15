#if canImport(UIKit)
import UIKit

public struct TringifyCheckoutConfiguration {
    public enum ColorScheme: Sendable {
        case light, dark, automatic
    }

    /// The "Leave checkout?" action sheet's text.
    public struct LeaveConfirmation: Sendable {
        public var title: String
        public var message: String?
        public var leave: String
        public var stay: String

        public init(title: String = "Leave checkout?", message: String? = "Your order has not been placed yet.",
                    leave: String = "Leave", stay: String = "Stay") {
            self.title = title
            self.message = message
            self.leave = leave
            self.stay = stay
        }
    }

    /// Hosts whose pages stay in the sheet, besides the checkout's own origin.
    public static let defaultGatewayHosts = [
        "*.razorpay.com", "*.stripe.com", "*.stripe.network", "*.paypal.com", "*.paypalobjects.com",
        "*.phonepe.com", "*.paytm.in", "*.paytm.com", "*.cashfree.com", "*.payu.in", "*.checkout.com",
        "*.klarna.com", "*.klarnaservices.com", "*.klarnacdn.net",
    ]

    /// Sets the sheet's `overrideUserInterfaceStyle` (the page follows it through `prefers-color-scheme`).
    public var colorScheme: ColorScheme
    public var tintColor: UIColor?
    public var title: String
    /// Ask before closing while a checkout or payment page shows and the order is not placed.
    public var confirmDismiss: Bool
    public var leaveConfirmation: LeaveConfirmation
    /// How long a preloaded checkout can be reused.
    public var preloadLifetime: TimeInterval
    /// `*.example.com` or `pay.example.com`. Links the shopper taps to other hosts open in Safari.
    public var gatewayHosts: [String]
    /// Treat 3-D Secure / ACS hosts (`acs…`, `3ds…`, `…3dsecure…` labels) as gateways.
    public var threeDSHostsAreGateways: Bool

    public init(colorScheme: ColorScheme = .automatic,
                tintColor: UIColor? = nil,
                title: String = "Checkout",
                confirmDismiss: Bool = true,
                leaveConfirmation: LeaveConfirmation = LeaveConfirmation(),
                preloadLifetime: TimeInterval = 300,
                gatewayHosts: [String] = TringifyCheckoutConfiguration.defaultGatewayHosts,
                threeDSHostsAreGateways: Bool = true) {
        self.colorScheme = colorScheme
        self.tintColor = tintColor
        self.title = title
        self.confirmDismiss = confirmDismiss
        self.leaveConfirmation = leaveConfirmation
        self.preloadLifetime = preloadLifetime
        self.gatewayHosts = gatewayHosts
        self.threeDSHostsAreGateways = threeDSHostsAreGateways
    }

    var gateways: GatewayHosts {
        GatewayHosts(patterns: gatewayHosts, threeDSHosts: threeDSHostsAreGateways)
    }

    var interfaceStyle: UIUserInterfaceStyle {
        switch colorScheme {
        case .light: return .light
        case .dark: return .dark
        case .automatic: return .unspecified
        }
    }
}
#endif
