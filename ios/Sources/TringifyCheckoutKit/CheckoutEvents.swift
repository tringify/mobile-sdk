import Foundation

/// The hosted checkout's bridge: what it is called and how it marks its messages.
public enum CheckoutKitBridge {
    /// Every message carries `protocol: "tringify-checkout-kit/1"`.
    public static let protocolVersion = "tringify-checkout-kit/1"
    /// The page posts to `window.webkit.messageHandlers.tringifyCheckout`.
    public static let messageHandlerName = "tringifyCheckout"
    /// `?checkout_kit=1` on the first URL turns the bridge on for the web view's session.
    public static let queryParameter = "checkout_kit"
}

/// The payment page that loaded (`checkout:loaded`).
public struct CheckoutPage: RawRepresentable, Hashable, Sendable, CustomStringConvertible {
    public let rawValue: String

    public init(rawValue: String) {
        self.rawValue = rawValue
    }

    public static let checkout = CheckoutPage(rawValue: "checkout")
    public static let paymentStatus = CheckoutPage(rawValue: "payment_status")
    public static let confirmation = CheckoutPage(rawValue: "confirmation")
    public static let orderStatus = CheckoutPage(rawValue: "order_status")
    public static let paymentLink = CheckoutPage(rawValue: "payment_link")

    public var description: String { rawValue }
}

/// The order the shopper placed (`checkout:completed`, once per order).
public struct CheckoutCompletedEvent: Equatable, Sendable {
    public let orderID: String
    public let orderNumber: String
    public let total: Decimal
    /// ISO 4217 code, for example `INR`.
    public let currency: String

    public init(orderID: String, orderNumber: String, total: Decimal, currency: String) {
        self.orderID = orderID
        self.orderNumber = orderNumber
        self.total = total
        self.currency = currency
    }
}

public enum CheckoutError: Error, Equatable, Sendable {
    /// The checkout session expired: create a new one.
    case expired
    /// A page answered with an HTTP error (`code` is `page_error` unless the page names another).
    case pageError(code: String, status: Int)
    /// The page could not be loaded: offline, DNS, TLS.
    case network(code: Int, description: String)
    /// A payment app link (UPI and others) that no installed app opens. Checkout stays open
    /// and the shopper can pick another way to pay.
    case appNotInstalled(URL)

    /// The sheet stays usable after this error.
    public var isRecoverable: Bool {
        if case .appNotInstalled = self { return true }
        return false
    }
}

extension CheckoutError: LocalizedError {
    public var errorDescription: String? {
        switch self {
        case .expired: return "The checkout session expired."
        case .pageError(let code, let status): return "The checkout page answered \(status) (\(code))."
        case .network(_, let description): return description
        case .appNotInstalled(let url): return "No installed app opens \(url.scheme ?? "this") links."
        }
    }
}

/// How the shopper left the confirmation or order status page (`checkout:exit`).
public enum CheckoutExitAction: String, Equatable, Sendable {
    /// Continue shopping or the store logo: back to shopping in the app.
    case continueShopping = "continue_shopping"
    /// View in your account: the order in the app.
    case viewOrder = "view_order"
}

public enum TringifyCheckoutEvent: Equatable, Sendable {
    case loaded(CheckoutPage)
    case completed(CheckoutCompletedEvent)
    /// Dismissed before the order was placed.
    case cancelled
    case error(CheckoutError)
    /// An analytics event the page's own pixels received, with the ID the store recorded.
    case pixel(type: String, eventID: String)
    /// The shopper left the confirmation or order status page with one of its
    /// buttons. The sheet closes; show what the action names in the app.
    case exit(action: CheckoutExitAction, orderID: String?)
}

/// Reads one bridge message: a dictionary (iOS) or a JSON string (Android, React Native).
enum CheckoutMessage {
    static func event(from body: Any) -> TringifyCheckoutEvent? {
        var object = body as? [String: Any]
        if object == nil, let text = body as? String, let data = text.data(using: .utf8) {
            object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        }
        guard let object,
              object["protocol"] as? String == CheckoutKitBridge.protocolVersion,
              let type = object["type"] as? String else { return nil }
        let data = object["data"] as? [String: Any] ?? [:]
        switch type {
        case "checkout:loaded":
            guard let page = text(data["page"]) else { return nil }
            return .loaded(CheckoutPage(rawValue: page))
        case "checkout:completed":
            guard let orderID = text(data["order_id"]),
                  let totalText = text(data["total"]),
                  let total = Decimal(string: totalText, locale: Locale(identifier: "en_US_POSIX")) else { return nil }
            return .completed(CheckoutCompletedEvent(orderID: orderID,
                                                     orderNumber: text(data["order_number"]) ?? "",
                                                     total: total,
                                                     currency: text(data["currency"]) ?? ""))
        case "checkout:error":
            let code = text(data["code"]) ?? "page_error"
            if code == "checkout_expired" { return .error(.expired) }
            return .error(.pageError(code: code, status: integer(data["status"]) ?? 0))
        case "checkout:exit":
            guard let action = text(data["action"]).flatMap(CheckoutExitAction.init(rawValue:)) else { return nil }
            return .exit(action: action, orderID: text(data["order_id"]))
        case "checkout:pixel":
            guard let pixelType = text(data["type"]), let eventID = text(data["event_id"]) else { return nil }
            return .pixel(type: pixelType, eventID: eventID)
        default:
            return nil
        }
    }

    private static func text(_ value: Any?) -> String? {
        if let string = value as? String { return string.isEmpty ? nil : string }
        if let number = value as? NSNumber { return number.stringValue }
        return nil
    }

    private static func integer(_ value: Any?) -> Int? {
        if let number = value as? NSNumber { return number.intValue }
        if let string = value as? String { return Int(string) }
        return nil
    }
}
