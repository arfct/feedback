import Foundation

/// Version 2 of the relay's API: envelopes, and finding a product by surface.
/// These calls don't use `product`: the envelope names its own.
extension RevisionRelay {
    /// `POST /v2/reports`. With parts, a `multipart/form-data` body of the
    /// `report` part and one part per attachment; with none, the envelope as
    /// `application/json`. A retry with the same envelope id returns the first
    /// receipt with `replayed: true`. `context.x-local` is never sent.
    ///
    /// - Parameters:
    ///   - token: The GitHub token. Required for `system` and `extension` clients.
    ///   - key: A publishable key, `fbk_pub_...`, sent as `X-Feedback-Key`.
    public func send(_ envelope: ReportEnvelope, attachments: [ReportPart], token: String? = nil, key: String? = nil) async throws(RevisionError) -> ReportReceipt {
        let envelope = envelope.withoutLocal
        var request = URLRequest(url: url("/v2/reports"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("token \(token)", forHTTPHeaderField: "Authorization") }
        if let key { request.setValue(key, forHTTPHeaderField: "X-Feedback-Key") }
        if attachments.isEmpty && (envelope.attachments ?? []).isEmpty {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            do { request.httpBody = try envelope.encoded() } catch { throw .invalidReport("The report could not be encoded.") }
        } else {
            let form = try envelope.form(parts: attachments)
            request.setValue(form.contentType, forHTTPHeaderField: "Content-Type")
            request.httpBody = form.encoded()
        }
        request.timeoutInterval = 60
        let result = try await perform(request)
        do {
            return try JSONDecoder().decode(ReportReceipt.self, from: result.0)
        } catch {
            throw .badResponse(status: result.1.statusCode)
        }
    }

    /// `GET /v2/products/resolve?bundleId=&origin=&package=`: the products whose
    /// configured surfaces match. Needs a GitHub token.
    public func resolveProducts(bundleId: String? = nil, origin: String? = nil, package: String? = nil, token: String) async throws(RevisionError) -> [ProductSummary] {
        var query: [String: String] = [:]
        if let bundleId { query["bundleId"] = bundleId }
        if let origin { query["origin"] = origin }
        if let package { query["package"] = package }
        var request = URLRequest(url: url("/v2/products/resolve", query: query))
        request.setValue("token \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 10
        let result = try await perform(request)
        guard let list = ProductSummary.list(from: result.0) else { throw .badResponse(status: result.1.statusCode) }
        return list
    }

    /// `GET /v2/products`: the products the token's login can read.
    public func products(token: String) async throws(RevisionError) -> [ProductSummary] {
        var request = URLRequest(url: url("/v2/products"))
        request.setValue("token \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 10
        let result = try await perform(request)
        guard let list = ProductSummary.list(from: result.0) else { throw .badResponse(status: result.1.statusCode) }
        return list
    }

    /// The same relay for another product.
    public func with(product: String) -> RevisionRelay {
        RevisionRelay(product: product, baseURL: baseURL, transport: transport)
    }
}
