import SwiftUI

/// The front desk: pairing first, then the console's three views as tabs, plus a settings
/// tab for the connection. Polling runs while the app is on screen.
struct ContentView: View {
    @EnvironmentObject private var store: PhoneStore

    var body: some View {
        Group {
            if store.paired {
                TabView {
                    ChatView()
                        .tabItem { Label("会話", systemImage: "bubble.left.and.bubble.right") }
                    MemoryView()
                        .tabItem { Label("頭の中", systemImage: "brain") }
                    WorkView()
                        .tabItem { Label("仕事", systemImage: "tray.full") }
                        .badge(badgeCount)
                    SettingsView()
                        .tabItem { Label("設定", systemImage: "gearshape") }
                }
            } else {
                PairingView()
            }
        }
        .task { await store.pollLoop() }
    }

    private var badgeCount: Int {
        guard let work = store.state?.work else { return 0 }
        return (work.waiting.on ? (work.waiting.count ?? 1) : 0) + (work.card != nil ? 1 : 0)
    }
}

struct SettingsView: View {
    @EnvironmentObject private var store: PhoneStore

    var body: some View {
        NavigationStack {
            Form {
                Section("接続中の Mac") {
                    LabeledContent("アドレス", value: store.host)
                    LabeledContent("ポート", value: String(store.port))
                    LabeledContent("状態", value: store.reachable ? "接続中" : "未接続")
                }
                if let error = store.lastError {
                    Section {
                        Text(error).foregroundStyle(.red)
                    }
                }
                Section {
                    Button("ペアリングをやり直す", role: .destructive) { store.unpair() }
                } footer: {
                    Text("ペアリングコードは iPhone のキーチェーンに保存されています。Mac 側で新しいコードを作ると、ここでやり直しが必要です。")
                }
            }
            .navigationTitle("設定")
        }
    }
}
