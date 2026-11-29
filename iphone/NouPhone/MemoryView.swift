import SwiftUI

/// 頭の中: what she remembers and what she has promised — the console's memory view,
/// read-only on the phone (edits stay on the Mac).
struct MemoryView: View {
    @EnvironmentObject private var store: PhoneStore

    var body: some View {
        NavigationStack {
            List {
                Section("覚えていること") {
                    if let facts = store.state?.facts, !facts.isEmpty {
                        ForEach(facts) { fact in
                            Text(fact.text)
                        }
                    } else {
                        Text("まだ何も覚えていません。")
                            .foregroundStyle(.secondary)
                    }
                }
                Section("約束・リマインダー") {
                    if let commitments = store.state?.commitments, !commitments.isEmpty {
                        ForEach(commitments) { c in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c.text)
                                if let when = c.when, !when.isEmpty {
                                    Text(c.overdue == true ? "期限切れ · \(when)" : when)
                                        .font(.footnote)
                                        .foregroundStyle(c.overdue == true ? .red : .secondary)
                                }
                            }
                        }
                    } else {
                        Text("開いている約束はありません。")
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle("頭の中")
            .refreshable { await store.refresh() }
        }
    }
}
