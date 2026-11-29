import SwiftUI

/// First run: the Mac's address, its phone-link port, and the pairing code the panel shows.
/// Nothing is saved until the Mac answers a /state request with that code.
struct PairingView: View {
    @EnvironmentObject private var store: PhoneStore
    @State private var host = ""
    @State private var portText = "8791"
    @State private var token = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Mac のアドレス（例: 192.168.1.10）", text: $host)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                    TextField("ポート", text: $portText)
                        .keyboardType(.numberPad)
                    SecureField("ペアリングコード", text: $token)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("Mac とペアリング")
                } footer: {
                    Text("Mac の Roamies のパネル（General → Phone link）をオンにすると、ペアリングコードが表示されます。アドレスは同じ Wi-Fi の Mac の IP、または Tailscale のアドレスです。")
                }
                if let error {
                    Section { Text(error).foregroundStyle(.red) }
                }
                Section {
                    Button {
                        Task { await connect() }
                    } label: {
                        HStack {
                            Text("接続する")
                            if busy { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(busy || host.isEmpty || token.isEmpty)
                }
            }
            .navigationTitle("Nou")
        }
    }

    private func connect() async {
        busy = true
        error = nil
        error = await store.pair(host: host, port: Int(portText) ?? 8791, token: token)
        busy = false
    }
}
