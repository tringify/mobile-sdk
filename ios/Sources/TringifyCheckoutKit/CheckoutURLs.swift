import Foundation

public enum CheckoutURLs {
    /// The URL the sheet loads: the checkout URL with `checkout_kit=1` in its query.
    public static func sheetURL(for checkoutURL: URL) -> URL {
        guard var components = URLComponents(url: checkoutURL, resolvingAgainstBaseURL: false) else { return checkoutURL }
        let kept = (components.percentEncodedQuery ?? "")
            .split(separator: "&")
            .filter { $0 != Substring(CheckoutKitBridge.queryParameter) && !$0.hasPrefix(CheckoutKitBridge.queryParameter + "=") }
            .map(String.init)
        components.percentEncodedQuery = (kept + [CheckoutKitBridge.queryParameter + "=1"]).joined(separator: "&")
        return components.url ?? checkoutURL
    }

    /// Same scheme (https only), host and port.
    static func sameOrigin(_ url: URL, as checkoutURL: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", checkoutURL.scheme?.lowercased() == "https",
              let host = url.host?.lowercased(), host == checkoutURL.host?.lowercased() else { return false }
        return effectivePort(url.port) == effectivePort(checkoutURL.port)
    }

    static func effectivePort(_ port: Int?) -> Int {
        guard let port, port > 0 else { return 443 }
        return port
    }
}

/// Hosts of payment gateways whose pages stay inside the sheet.
struct GatewayHosts: Sendable {
    let patterns: [String]
    let threeDSHosts: Bool

    init(patterns: [String], threeDSHosts: Bool) {
        self.patterns = patterns.map { $0.lowercased() }
        self.threeDSHosts = threeDSHosts
    }

    /// `*.example.com` matches example.com and every subdomain; other patterns match exactly.
    /// 3-D Secure and ACS hosts (a label starting with `acs` or `3ds`, or containing `3dsecure`) match too.
    func contains(_ rawHost: String?) -> Bool {
        guard let host = rawHost?.lowercased(), !host.isEmpty else { return false }
        for pattern in patterns {
            if pattern.hasPrefix("*.") {
                let base = String(pattern.dropFirst(2))
                if host == base || host.hasSuffix("." + base) { return true }
            } else if host == pattern {
                return true
            }
        }
        guard threeDSHosts else { return false }
        let labels = host.split(separator: ".").dropLast()
        return labels.contains { $0.hasPrefix("acs") || $0.hasPrefix("3ds") || $0.contains("3dsecure") }
    }
}
