import SwiftUI

/// 仕事: the work board — an approval card waiting on the Mac, hub requests still
/// outstanding, and the latest answers and digests. Read-only, like the console's.
struct WorkView: View {
    @EnvironmentObject private var store: PhoneStore

    var body: some View {
        NavigationStack {
            List {
                if let card = store.state?.work.card {
                    Section {
                        Label {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("承認カードが出ています")
                                    .font(.headline)
                                Text(card.summary ?? "")
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                                Text("Mac の Muse アプリで確認してください。声で承認する場合は Mac の前で。")
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                            }
                        } icon: {
                            Image(systemName: "exclamationmark.shield")
                                .foregroundStyle(.orange)
                        }
                    }
                }
                Section("返事待ちの依頼") {
                    if let waiting = store.state?.work.waiting, waiting.on {
                        ForEach(waiting.ids ?? [], id: \.self) { id in
                            HStack {
                                Text("req-\(id).md")
                                Spacer()
                                if let since = waiting.since {
                                    Text(since.jsDate, style: .relative)
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                        Text(waiting.soft == true ? "Muse の返事はまだ来ていません" : "Muse の返事を待っています")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    } else {
                        Text("返事待ちはありません。")
                            .foregroundStyle(.secondary)
                    }
                }
                Section("最近の回答・ダイジェスト") {
                    if let items = store.state?.work.items, !items.isEmpty {
                        ForEach(items) { item in
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 6) {
                                    Text(item.sub == "digest" ? "ダイジェスト" : "回答")
                                        .font(.caption)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(Color.accentColor.opacity(0.15), in: Capsule())
                                    if item.told == true {
                                        Text("伝達済み")
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    if let at = item.at {
                                        Text(at.jsDate, style: .relative)
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                Text(item.outcome ?? item.name)
                                Text(item.name)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    } else {
                        Text("まだ何も届いていません。")
                            .foregroundStyle(.secondary)
                    }
                }
                if let dir = store.state?.work.hubDir {
                    Section {
                        Text("ハブ: \(dir)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle("仕事")
            .refreshable { await store.refresh() }
        }
    }
}
