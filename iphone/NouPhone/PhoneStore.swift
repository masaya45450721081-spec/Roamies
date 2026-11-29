import Combine
import Foundation

/// Everything the screens share: the pairing (host in UserDefaults, token in the Keychain),
/// the latest state and chat from the Mac, and the polling that keeps them fresh.
@MainActor
final class PhoneStore: ObservableObject {
    @Published var paired = false
    @Published var host = ""
    @Published var port = 8791
    @Published var state: ConsoleState?
    @Published var chat: [ChatEvent] = []
    @Published var lastError: String?
    @Published var reachable = false

    private static let hostKey = "phone.host"
    private static let portKey = "phone.port"

    init() {
        host = UserDefaults.standard.string(forKey: Self.hostKey) ?? ""
        let savedPort = UserDefaults.standard.integer(forKey: Self.portKey)
        port = savedPort > 0 ? savedPort : 8791
        paired = !host.isEmpty && Keychain.loadToken() != nil
    }

    var client: APIClient? {
        guard paired, let token = Keychain.loadToken() else { return nil }
        return APIClient(host: host, port: port, token: token)
    }

    var name: String { state?.name ?? "Nou" }

    /// Tests the address and code against the Mac, and only then keeps them.
    func pair(host: String, port: Int, token: String) async -> String? {
        let probe = APIClient(host: host, port: port, token: token)
        do {
            state = try await probe.state()
        } catch {
            return (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        self.host = host
        self.port = port
        UserDefaults.standard.set(host, forKey: Self.hostKey)
        UserDefaults.standard.set(port, forKey: Self.portKey)
        Keychain.saveToken(token)
        paired = true
        reachable = true
        lastError = nil
        await refresh()
        return nil
    }

    func unpair() {
        paired = false
        state = nil
        chat = []
        reachable = false
        Keychain.deleteToken()
    }

    func refresh() async {
        guard let client else { return }
        do {
            state = try await client.state()
            chat = try await client.chat()
            reachable = true
            lastError = nil
        } catch {
            reachable = false
            lastError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    func say(_ text: String) async {
        guard let client else { return }
        do {
            try await client.say(text)
            await refresh()
        } catch {
            lastError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    /// Polls while the app is on screen; the Mac's answers arrive within a few seconds.
    func pollLoop() async {
        while !Task.isCancelled {
            if paired { await refresh() }
            try? await Task.sleep(for: .seconds(3))
        }
    }
}
