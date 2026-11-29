import Foundation

enum PhoneError: Error, LocalizedError {
    case badAddress
    case unauthorized // the pairing code was refused (401)
    case http(Int)
    case unreachable(String)

    var errorDescription: String? {
        switch self {
        case .badAddress: return "Mac のアドレスが正しくありません。"
        case .unauthorized: return "ペアリングコードが違います。Mac のパネルで確認してください。"
        case .http(let code): return "Mac からエラーが返りました（\(code)）。"
        case .unreachable(let why): return "Mac に接続できませんでした。\(why)"
        }
    }
}

/// The Mac's phone link (sidecar/phoneapi.mjs): three endpoints, one Bearer token.
struct APIClient {
    var host: String
    var port: Int
    var token: String

    var baseURL: URL? {
        var parts = URLComponents()
        parts.scheme = "http"
        parts.host = host.trimmingCharacters(in: .whitespaces)
        parts.port = port
        return parts.url
    }

    private func request(_ method: String, _ path: String, body: Data? = nil) async throws -> Data {
        guard let base = baseURL else { throw PhoneError.badAddress }
        var req = URLRequest(url: base.appendingPathComponent(path))
        req.httpMethod = method
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        req.timeoutInterval = 10
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch {
            throw PhoneError.unreachable("同じ Wi-Fi か Tailscale でつながっているか、Mac で Roamies が起動しているか確認してください。")
        }
        guard let http = response as? HTTPURLResponse else { throw PhoneError.unreachable("") }
        if http.statusCode == 401 { throw PhoneError.unauthorized }
        guard (200..<300).contains(http.statusCode) else { throw PhoneError.http(http.statusCode) }
        return data
    }

    func state() async throws -> ConsoleState {
        try JSONDecoder().decode(ConsoleState.self, from: await request("GET", "state"))
    }

    func chat() async throws -> [ChatEvent] {
        try JSONDecoder().decode(ChatResponse.self, from: await request("GET", "chat")).events
    }

    func say(_ text: String) async throws {
        let body = try JSONEncoder().encode(["text": text])
        _ = try await request("POST", "say", body: body)
    }
}
