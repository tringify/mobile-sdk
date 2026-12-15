import Foundation
import React
import TringifyCheckoutKit
import UIKit

/// `NativeModules.TringifyCheckoutKit`: events go out as `TringifyCheckoutKitEvent` with a `type`.
@objc(TringifyCheckoutKit)
final class TringifyCheckoutKitModule: RCTEventEmitter {
    static let eventName = "TringifyCheckoutKitEvent"
    private var hasListeners = false
    private var sheet: TringifyCheckoutSheet?

    override static func requiresMainQueueSetup() -> Bool { true }

    override func supportedEvents() -> [String]! { [Self.eventName] }

    override func startObserving() { hasListeners = true }

    override func stopObserving() { hasListeners = false }

    @objc(preload:resolver:rejecter:)
    func preload(_ url: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let checkoutURL = URL(string: url) else {
            reject("invalid_url", "Not a URL: \(url)", nil)
            return
        }
        Task { @MainActor in
            TringifyCheckoutKit.preload(checkoutURL: checkoutURL)
            resolve(nil)
        }
    }

    @objc(present:options:resolver:rejecter:)
    func present(_ url: String, options: NSDictionary?, resolver resolve: @escaping RCTPromiseResolveBlock,
                 rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let checkoutURL = URL(string: url) else {
            reject("invalid_url", "Not a URL: \(url)", nil)
            return
        }
        let values = options as? [String: Any] ?? [:]
        Task { @MainActor in
            guard let presenter = RCTPresentedViewController() else {
                reject("no_view_controller", "There is no view controller to present checkout from.", nil)
                return
            }
            self.sheet?.dismiss(animated: false)
            let sheet = TringifyCheckoutSheet(checkoutURL: checkoutURL, configuration: Self.configuration(values))
            sheet.onEvent = { [weak self] event in self?.emit(event) }
            self.sheet = sheet
            sheet.present(from: presenter) { resolve(nil) }
        }
    }

    @objc(invalidatePreload:rejecter:)
    func invalidatePreload(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        Task { @MainActor in
            TringifyCheckoutKit.invalidate()
            resolve(nil)
        }
    }

    @objc(dismissSheet:rejecter:)
    func dismissSheet(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        Task { @MainActor in
            guard let sheet = self.sheet else {
                resolve(nil)
                return
            }
            self.sheet = nil
            sheet.dismiss { resolve(nil) }
        }
    }

    @MainActor
    private func emit(_ event: TringifyCheckoutEvent) {
        var body: [String: Any]
        switch event {
        case .loaded(let page):
            body = ["type": "loaded", "page": page.rawValue]
        case .completed(let order):
            body = ["type": "completed", "orderId": order.orderID, "orderNumber": order.orderNumber,
                    "total": NSDecimalNumber(decimal: order.total).stringValue, "currency": order.currency]
        case .cancelled:
            body = ["type": "cancelled"]
        case .error(let error):
            body = ["type": "error", "message": error.localizedDescription, "recoverable": error.isRecoverable]
            switch error {
            case .expired:
                body["code"] = "checkout_expired"
            case .pageError(let code, let status):
                body["code"] = code
                body["status"] = status
            case .network(let code, _):
                body["code"] = "network_error"
                body["status"] = code
            case .appNotInstalled(let url):
                body["code"] = "app_not_installed"
                body["url"] = url.absoluteString
            }
        case .pixel(let type, let eventID):
            body = ["type": "pixel", "eventType": type, "eventId": eventID]
        case .exit(let action, let orderID):
            body = ["type": "exit", "action": action.rawValue]
            if let orderID { body["orderId"] = orderID }
        }
        if hasListeners {
            sendEvent(withName: Self.eventName, body: body)
        }
    }

    @MainActor
    private static func configuration(_ values: [String: Any]) -> TringifyCheckoutConfiguration {
        var configuration = TringifyCheckoutConfiguration()
        switch values["colorScheme"] as? String {
        case "light": configuration.colorScheme = .light
        case "dark": configuration.colorScheme = .dark
        default: configuration.colorScheme = .automatic
        }
        if let hex = values["tintColor"] as? String { configuration.tintColor = color(hex) }
        if let title = values["title"] as? String { configuration.title = title }
        if let confirm = values["confirmDismiss"] as? Bool { configuration.confirmDismiss = confirm }
        if let lifetime = values["preloadLifetime"] as? NSNumber { configuration.preloadLifetime = lifetime.doubleValue }
        if let hosts = values["gatewayHosts"] as? [String] { configuration.gatewayHosts = hosts }
        if let threeDS = values["threeDSHostsAreGateways"] as? Bool { configuration.threeDSHostsAreGateways = threeDS }
        if let leave = values["leaveConfirmation"] as? [String: Any] {
            var text = configuration.leaveConfirmation
            if let value = leave["title"] as? String { text.title = value }
            if let value = leave["message"] as? String { text.message = value }
            if let value = leave["leave"] as? String { text.leave = value }
            if let value = leave["stay"] as? String { text.stay = value }
            configuration.leaveConfirmation = text
        }
        return configuration
    }

    /// `#RRGGBB` or `#RRGGBBAA`.
    private static func color(_ hex: String) -> UIColor? {
        var digits = hex.trimmingCharacters(in: .whitespaces)
        if digits.hasPrefix("#") { digits.removeFirst() }
        guard digits.count == 6 || digits.count == 8, let value = UInt64(digits, radix: 16) else { return nil }
        let rgba = digits.count == 6 ? (value << 8) | 0xFF : value
        return UIColor(red: CGFloat((rgba >> 24) & 0xFF) / 255, green: CGFloat((rgba >> 16) & 0xFF) / 255,
                       blue: CGFloat((rgba >> 8) & 0xFF) / 255, alpha: CGFloat(rgba & 0xFF) / 255)
    }
}
