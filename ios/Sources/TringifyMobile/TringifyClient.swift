import Foundation

/// A Shopper API client for one store and one shopper.
///
///     let client = TringifyClient(storeDomain: "shop.example.com", shopKey: "tfpk_…")
///     try await client.createSession(SessionInput(country: "IN", consent: TrackingConsent.current(analytics: true),
///                                                 app: AppContext(appID: Bundle.main.bundleIdentifier!)))
public actor TringifyClient {
    public static let apiVersion = "2026-11"

    public nonisolated let storeDomain: String
    public nonisolated let baseURL: URL
    private let shopKey: String
    private let store: SessionStore
    private let storageKey: String
    private let urlSession: URLSession
    private var session: StoredSession?
    private var loaded = false
    private var pendingLanding: (url: String, referrer: String?)?

    public init(storeDomain: String, shopKey: String, store: SessionStore = KeychainSessionStore(),
                urlSession: URLSession = .shared) {
        let domain = storeDomain.lowercased()
            .replacingOccurrences(of: "https://", with: "")
            .replacingOccurrences(of: "http://", with: "")
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        self.storeDomain = domain
        self.baseURL = URL(string: "https://\(domain)/api/shop/\(TringifyClient.apiVersion)")!
        self.shopKey = shopKey
        self.store = store
        self.storageKey = "tringify.shop.session:\(domain)"
        self.urlSession = urlSession
    }

    // MARK: Session

    /// The stored session, if it has not expired.
    public func storedSession() -> StoredSession? {
        if !loaded {
            loaded = true
            if let data = store.load(key: storageKey), let saved = try? JSONDecoder().decode(StoredSession.self, from: data) {
                session = saved
            }
        }
        if let expires = session?.expiresAt, let date = ISO8601DateFormatter().date(from: expires), date <= Date() {
            clearSession()
        }
        return session
    }

    private func keep(_ next: StoredSession?) {
        session = next
        loaded = true
        if let next, let data = try? JSONEncoder().encode(next) {
            store.save(data, key: storageKey)
        } else {
            store.remove(key: storageKey)
        }
    }

    public func clearSession() {
        keep(nil)
    }

    /// `POST /sessions`: starts a session and keeps its token. A pending landing URL is sent with it.
    @discardableResult
    public func createSession(_ input: SessionInput) async throws -> SessionResponse {
        var body = input
        if body.landingURL == nil, let pending = pendingLanding {
            body.landingURL = pending.url
            if body.referrer == nil { body.referrer = pending.referrer }
        }
        let response: SessionResponse = try await send("POST", "/sessions", body: body, withSession: false)
        pendingLanding = nil
        if let token = response.session.token {
            keep(StoredSession(id: response.session.id, token: token, expiresAt: response.session.expiresAt))
        }
        return response
    }

    /// `PUT /sessions/{id}/consent`.
    @discardableResult
    public func updateConsent(_ consent: ConsentInput) async throws -> SessionResponse {
        guard let current = storedSession() else { throw Self.noSession }
        return try await send("PUT", "/sessions/\(current.id)/consent", body: consent)
    }

    /// Handles a link the app was opened with. A new session starts a new
    /// guest cart, so by default one is started only when there is none;
    /// otherwise the link goes with the next session.
    @discardableResult
    public func handleOpenURL(_ url: URL, session input: SessionInput, referrer: String? = nil,
                              alwaysStartSession: Bool = false) async throws -> DeepLink? {
        guard let link = DeepLink(url: url, storeDomain: storeDomain) else { return nil }
        if alwaysStartSession || storedSession() == nil {
            var body = input
            body.landingURL = link.landingURL.absoluteString
            body.referrer = referrer
            try await createSession(body)
        } else {
            pendingLanding = (link.landingURL.absoluteString, referrer)
        }
        return link
    }

    // MARK: Events

    /// `POST /events` (at most 20). Each accepted event's `eventID` is the ID to give Meta or Firebase.
    public func track(_ events: [EventInput]) async throws -> [AcceptedEvent] {
        struct Body: Encodable { let events: [EventInput] }
        struct Answer: Decodable { let events: [AcceptedEvent] }
        let answer: Answer = try await send("POST", "/events", body: Body(events: Array(events.prefix(20))))
        return answer.events
    }

    public func trackPageView(url: String, pageType: String = "page", slug: String? = nil) async throws -> AcceptedEvent? {
        var payload: [String: JSONValue] = ["page_type": .string(pageType)]
        if let slug { payload["slug"] = .string(slug) }
        return try await track([EventInput(type: "page_view", url: url, payload: payload)]).first
    }

    public func trackProductView(productID: Int64, variantID: Int64? = nil, url: String? = nil) async throws -> AcceptedEvent? {
        var payload: [String: JSONValue] = ["product_id": .number(Double(productID))]
        if let variantID { payload["variant_id"] = .number(Double(variantID)) }
        return try await track([EventInput(type: "product_viewed", url: url, payload: payload)]).first
    }

    public func trackSearch(query: String, resultsTotal: Int? = nil, url: String? = nil) async throws -> AcceptedEvent? {
        var payload: [String: JSONValue] = ["query": .string(query)]
        if let resultsTotal { payload["results_total"] = .number(Double(resultsTotal)) }
        return try await track([EventInput(type: "search", url: url, payload: payload)]).first
    }

    // MARK: Cart and checkout

    private struct CartAnswer: Decodable { let cart: Cart }
    private struct CheckoutAnswer: Decodable { let checkout_session: CheckoutSession }

    public func cart() async throws -> Cart {
        let answer: CartAnswer = try await send("GET", "/cart", body: Optional<String>.none)
        return answer.cart
    }

    /// `POST /cart/items`. One refused item adds nothing.
    @discardableResult
    public func addToCart(_ items: [CartItemInput]) async throws -> Cart {
        struct Body: Encodable { let items: [CartItemInput] }
        let answer: CartAnswer = try await send("POST", "/cart/items", body: Body(items: items))
        return answer.cart
    }

    /// `POST /cart/checkout`: open the returned `checkoutURL` in an in-app browser.
    public func checkout(email: String? = nil, discountCode: String? = nil) async throws -> CheckoutSession {
        struct Body: Encodable {
            let email: String?
            let discount_code: String?
        }
        let answer: CheckoutAnswer = try await send("POST", "/cart/checkout", body: Body(email: email, discount_code: discountCode))
        return answer.checkout_session
    }

    /// `POST /checkout-sessions` with the given lines (an app surface's buy now).
    public func createCheckoutSession(lines: [CartItemInput]) async throws -> CheckoutSession {
        struct Body: Encodable { let lines: [CartItemInput] }
        let answer: CheckoutAnswer = try await send("POST", "/checkout-sessions", body: Body(lines: lines))
        return answer.checkout_session
    }

    // MARK: App surfaces

    /// `POST /surface-launches`: returns the URL to load in a WKWebView with `SurfaceMessageHandler`.
    public func createSurfaceLaunch(appID: String, surfaceKey: String, productID: Int64, variantID: Int64? = nil) async throws -> URL {
        struct Body: Encodable {
            let app_id: String
            let surface_key: String
            let product_id: Int64
            let variant_id: Int64?
        }
        struct Answer: Decodable { let url: String }
        let answer: Answer = try await send("POST", "/surface-launches",
                                            body: Body(app_id: appID, surface_key: surfaceKey, product_id: productID, variant_id: variantID))
        guard let url = URL(string: answer.url) else { throw TringifyError(status: 0, code: "BAD_RESPONSE", message: "No launch URL.", field: nil) }
        return url
    }

    // MARK: Transport

    static let noSession = TringifyError(status: 401, code: "SHOP_API_SESSION_REQUIRED", message: "Start a shopper session first.", field: nil)

    /// Sends any Shopper API request; `path` starts with "/".
    public func send<Body: Encodable, Answer: Decodable>(_ method: String, _ path: String, body: Body?,
                                                         withSession: Bool = true) async throws -> Answer {
        var request = URLRequest(url: URL(string: baseURL.absoluteString + path)!)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(shopKey, forHTTPHeaderField: "Tringify-Shop-Key")
        if withSession, let current = storedSession() {
            request.setValue(current.token, forHTTPHeaderField: "Tringify-Shop-Session")
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await urlSession.data(for: request)
        } catch {
            throw TringifyError(status: 0, code: "NETWORK_ERROR", message: error.localizedDescription, field: nil)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let error = Self.error(status: status, data: data)
            if error.code == Self.noSession.code && withSession { clearSession() }
            throw error
        }
        return try JSONDecoder().decode(Answer.self, from: data)
    }

    private static func error(status: Int, data: Data) -> TringifyError {
        struct Body: Decodable {
            struct Detail: Decodable { let code: String; let message: String?; let field: String? }
            let error: Detail
        }
        if let body = try? JSONDecoder().decode(Body.self, from: data) {
            return TringifyError(status: status, code: body.error.code, message: body.error.message ?? body.error.code, field: body.error.field)
        }
        return TringifyError(status: status, code: "HTTP_\(status)", message: "The Shopper API answered \(status).", field: nil)
    }
}
