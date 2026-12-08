import Foundation

/// A link the app was opened with (Universal Link or custom scheme), read the
/// way the store reads a landing URL.
public struct DeepLink: Sendable {
    /// The link as received.
    public let url: URL
    public let isCustomScheme: Bool
    /// The https URL on the store to send as `landing_url`.
    public let landingURL: URL
    public let path: String
    /// UTM tags by name; utm_source and utm_medium lower-cased.
    public let utm: [String: String]
    /// Click IDs by the name the store records (gclid, fbclid, sccid…).
    public let clickIDs: [String: String]
    /// gad_source, gad_campaignid.
    public let campaignMetadata: [String: String]

    public var hasAttribution: Bool { !utm.isEmpty || !clickIDs.isEmpty || !campaignMetadata.isEmpty }

    /// Click IDs the store records, with the other spellings it accepts.
    public static let clickIDParameters: [(key: String, aliases: [String])] = [
        ("gclid", []), ("dclid", []), ("wbraid", []), ("gbraid", []), ("srsltid", []), ("msclkid", []),
        ("fbclid", []), ("ttclid", []), ("sccid", ["ScCid"]), ("li_fat_id", []), ("twclid", []), ("epik", []),
        ("rdt_cid", []), ("yclid", []), ("nclid", []), ("ef_id", []), ("tblci", []),
        ("ob_click_id", ["OutbrainClickId"]), ("irclickid", []), ("awc", []), ("clickref", []), ("tduid", []),
    ]
    public static let campaignParameters: [(key: String, aliases: [String])] = [
        ("gad_source", ["gad"]), ("gad_campaignid", []),
    ]
    public static let utmParameters = [
        "utm_source", "utm_medium", "utm_campaign", "utm_id", "utm_term", "utm_content",
        "utm_source_platform", "utm_creative_format", "utm_marketing_tactic",
    ]

    /// `myapp://products/x?utm_source=y` becomes `https://<storeDomain>/products/x?utm_source=y`;
    /// an https link stays as it is. `mapPath` turns an app route into the store page it stands for.
    public init?(url: URL, storeDomain: String, mapPath: ((String) -> String)? = nil) {
        guard let scheme = url.scheme?.lowercased(),
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        var landing = URLComponents()
        landing.scheme = "https"
        landing.percentEncodedQuery = components.percentEncodedQuery
        if scheme == "http" || scheme == "https" {
            guard let host = components.host, !host.isEmpty else { return nil }
            landing.host = host
            landing.percentEncodedPath = components.percentEncodedPath.isEmpty ? "/" : components.percentEncodedPath
        } else {
            landing.host = storeDomain.lowercased()
            var path = (components.host.map { "/" + $0 } ?? "") + components.percentEncodedPath
            if !path.hasPrefix("/") { path = "/" + path }
            if let mapPath { path = mapPath(path) }
            landing.percentEncodedPath = path.hasPrefix("/") ? path : "/" + path
        }
        guard let landingURL = landing.url else { return nil }
        self.url = url
        self.isCustomScheme = scheme != "http" && scheme != "https"
        self.landingURL = landingURL
        self.path = landing.path

        var first: [String: String] = [:]
        for item in components.queryItems ?? [] where first[item.name] == nil {
            let value = (item.value ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            first[item.name] = String(value.prefix(512))
        }
        var utm: [String: String] = [:]
        for key in Self.utmParameters {
            guard var value = first[key], !value.isEmpty else { continue }
            if key == "utm_source" || key == "utm_medium" { value = value.lowercased() }
            utm[key] = value
        }
        func read(_ list: [(key: String, aliases: [String])]) -> [String: String] {
            var out: [String: String] = [:]
            for parameter in list {
                let value = ([parameter.key] + parameter.aliases).lazy.compactMap { first[$0] }.first { !$0.isEmpty }
                if let value { out[parameter.key] = value }
            }
            return out
        }
        self.utm = utm
        self.clickIDs = read(Self.clickIDParameters)
        self.campaignMetadata = read(Self.campaignParameters)
    }
}
