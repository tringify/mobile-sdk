import Foundation
#if canImport(AppTrackingTransparency)
import AppTrackingTransparency
#endif
#if canImport(AdSupport)
import AdSupport
#endif

/// Consent from App Tracking Transparency. The advertising purposes and the
/// IDFA only when the shopper authorized tracking; analytics and
/// personalisation come from your own consent screen.
public enum TrackingConsent {
    public static let advertisingPurposes = ["advertising", "advertising_data", "personalized_advertising"]
    static let zeroID = "00000000-0000-0000-0000-000000000000"

    /// - Parameters:
    ///   - authorized: ATT status is `.authorized`.
    ///   - advertisingID: the IDFA; ignored unless authorized.
    public static func consent(authorized: Bool, analytics: Bool = false, personalization: Bool = false,
                               advertisingID: String? = nil) -> ConsentInput {
        var purposes: [String] = []
        if analytics { purposes.append("analytics") }
        if authorized { purposes += advertisingPurposes }
        if personalization { purposes.append("personalization") }
        var id = ""
        if authorized, let raw = advertisingID?.lowercased(), raw != zeroID, UUID(uuidString: raw) != nil {
            id = raw
        }
        return ConsentInput(given: !purposes.isEmpty, purposes: purposes, advertisingID: id)
    }

    #if canImport(AppTrackingTransparency) && canImport(AdSupport) && os(iOS)
    /// The consent for the current ATT status, with the IDFA read only when authorized.
    public static func current(analytics: Bool = false, personalization: Bool = false) -> ConsentInput {
        let authorized = ATTrackingManager.trackingAuthorizationStatus == .authorized
        let idfa = authorized ? ASIdentifierManager.shared().advertisingIdentifier.uuidString : nil
        return consent(authorized: authorized, analytics: analytics, personalization: personalization, advertisingID: idfa)
    }

    /// Asks for tracking permission (once per install), then returns the consent.
    public static func request(analytics: Bool = false, personalization: Bool = false) async -> ConsentInput {
        _ = await ATTrackingManager.requestTrackingAuthorization()
        return current(analytics: analytics, personalization: personalization)
    }
    #endif
}
