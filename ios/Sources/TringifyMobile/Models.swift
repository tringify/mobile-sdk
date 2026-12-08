import Foundation

/// The app a `mobile_app` session runs in.
public struct AppContext: Codable, Sendable {
    public var platform: String
    public var appID: String
    public var appVersion: String?
    public var appBuild: String?
    public var osVersion: String?
    public var deviceModel: String?
    public var locale: String?
    public var timezone: String?
    public var advertisingID: String?

    enum CodingKeys: String, CodingKey {
        case platform
        case appID = "app_id"
        case appVersion = "app_version"
        case appBuild = "app_build"
        case osVersion = "os_version"
        case deviceModel = "device_model"
        case locale, timezone
        case advertisingID = "advertising_id"
    }

    public init(platform: String = "ios", appID: String, appVersion: String? = nil, appBuild: String? = nil,
                osVersion: String? = nil, deviceModel: String? = nil, locale: String? = nil,
                timezone: String? = nil, advertisingID: String? = nil) {
        self.platform = platform
        self.appID = appID
        self.appVersion = appVersion
        self.appBuild = appBuild
        self.osVersion = osVersion
        self.deviceModel = deviceModel
        self.locale = locale
        self.timezone = timezone
        self.advertisingID = advertisingID
    }
}

/// The consent body of `POST /sessions` and `PUT /sessions/{id}/consent`.
public struct ConsentInput: Codable, Sendable {
    public var given: Bool
    /// analytics, advertising, advertising_data, personalized_advertising, personalization
    public var purposes: [String]
    /// IDFA, kept only while advertising is allowed; "" removes it.
    public var advertisingID: String?

    enum CodingKeys: String, CodingKey {
        case given, purposes
        case advertisingID = "advertising_id"
    }

    public init(given: Bool, purposes: [String], advertisingID: String? = nil) {
        self.given = given
        self.purposes = purposes
        self.advertisingID = advertisingID
    }
}

public struct SessionInput: Codable, Sendable {
    public var country: String?
    public var language: String?
    public var landingURL: String?
    public var referrer: String?
    public var consent: ConsentInput?
    public var surface: String?
    public var app: AppContext?

    enum CodingKeys: String, CodingKey {
        case country, language
        case landingURL = "landing_url"
        case referrer, consent, surface, app
    }

    public init(country: String? = nil, language: String? = nil, landingURL: String? = nil, referrer: String? = nil,
                consent: ConsentInput? = nil, surface: String? = "mobile_app", app: AppContext? = nil) {
        self.country = country
        self.language = language
        self.landingURL = landingURL
        self.referrer = referrer
        self.consent = consent
        self.surface = surface
        self.app = app
    }
}

public struct StoredSession: Codable, Sendable {
    public var id: String
    public var token: String
    public var expiresAt: String?

    enum CodingKeys: String, CodingKey {
        case id, token
        case expiresAt = "expires_at"
    }
}

public struct SessionResponse: Decodable, Sendable {
    public struct Session: Decodable, Sendable {
        public let id: String
        public let token: String?
        public let browserID: String?
        public let surface: String?
        public let expiresAt: String?
        public let consent: JSONValue?

        enum CodingKeys: String, CodingKey {
            case id, token, surface, consent
            case browserID = "browser_id"
            case expiresAt = "expires_at"
        }
    }

    public let session: Session
    public let context: JSONValue?
    public let pixelContext: JSONValue?

    enum CodingKeys: String, CodingKey {
        case session, context
        case pixelContext = "pixel_context"
    }
}

public struct EventInput: Encodable, Sendable {
    /// page_view, product_viewed, search, rec_impression, rec_click, newsletter_signup, contact_submitted
    public var type: String
    public var url: String?
    public var payload: [String: JSONValue]

    public init(type: String, url: String? = nil, payload: [String: JSONValue] = [:]) {
        self.type = type
        self.url = url
        self.payload = payload
    }
}

public struct AcceptedEvent: Decodable, Sendable {
    public let type: String
    /// Pass it to other SDKs (Meta, Firebase) as their event ID to deduplicate.
    public let eventID: String
    public let event: JSONValue?

    enum CodingKeys: String, CodingKey {
        case type, event
        case eventID = "event_id"
    }
}

public struct CartItemInput: Encodable, Sendable {
    public var productID: Int64
    public var variantID: Int64?
    public var quantity: Int
    public var properties: [String: String]?
    /// A signed line from an app surface.
    public var lineArtifact: String?

    enum CodingKeys: String, CodingKey {
        case productID = "product_id"
        case variantID = "variant_id"
        case quantity, properties
        case lineArtifact = "line_artifact"
    }

    public init(productID: Int64, variantID: Int64? = nil, quantity: Int = 1, properties: [String: String]? = nil, lineArtifact: String? = nil) {
        self.productID = productID
        self.variantID = variantID
        self.quantity = quantity
        self.properties = properties
        self.lineArtifact = lineArtifact
    }
}

public struct Money: Decodable, Sendable {
    public let amount: String
    public let currency: String
    public let display: String
}

public struct CartLine: Decodable, Sendable {
    public let id: String
    public let productID: Int64
    public let variantID: Int64?
    public let title: String
    public let variantTitle: String?
    public let imageURL: String?
    public let quantity: Int
    public let unitPrice: Money?
    public let linePrice: Money?
    public let properties: [String: String]?
    public let available: Bool

    enum CodingKeys: String, CodingKey {
        case id, title, quantity, properties, available
        case productID = "product_id"
        case variantID = "variant_id"
        case variantTitle = "variant_title"
        case imageURL = "image_url"
        case unitPrice = "unit_price"
        case linePrice = "line_price"
    }
}

public struct Cart: Decodable, Sendable {
    public let id: String?
    public let currency: String
    public let lines: [CartLine]
    public let subtotal: Money
    public let itemCount: Int

    enum CodingKeys: String, CodingKey {
        case id, currency, lines, subtotal
        case itemCount = "item_count"
    }
}

public struct CheckoutSession: Decodable, Sendable {
    public let id: String
    public let status: String
    /// Open it in an in-app browser (SFSafariViewController or ASWebAuthenticationSession).
    public let checkoutURL: String?
    public let orderID: String?
    public let totals: JSONValue?
    public let requirements: [String]?

    enum CodingKeys: String, CodingKey {
        case id, status, totals, requirements
        case checkoutURL = "checkout_url"
        case orderID = "order_id"
    }
}

public struct LineArtifact: Sendable {
    public let token: String
    public let productID: Int64
    public let variantID: Int64?
    public let quantity: Int
    public let properties: [String: String]
}

/// A refusal or failure from the Shopper API.
public struct TringifyError: Error, Sendable, CustomStringConvertible {
    /// HTTP status; 0 when no answer came.
    public let status: Int
    /// Such as SHOP_API_SESSION_REQUIRED.
    public let code: String
    public let message: String
    public let field: String?

    public var description: String { "\(code) (\(status)): \(message)" }
}
