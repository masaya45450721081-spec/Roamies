import SwiftUI
import UIKit

/// The conversation: the same lines the console window shows, from the Mac's chat buffer.
/// The composer sends words to the Mac (POST /say); replies arrive by polling.
struct ChatView: View {
    @EnvironmentObject private var store: PhoneStore
    @State private var draft = ""

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 10) {
                            ForEach(store.chat) { event in
                                bubble(event)
                                    .id(event.id)
                            }
                        }
                        .padding()
                    }
                    .onChange(of: store.chat.last?.id) { _, _ in
                        if let last = store.chat.last {
                            withAnimation { proxy.scrollTo(last.id, anchor: .bottom) }
                        }
                    }
                }
                if let error = store.lastError, !store.reachable {
                    Text(error)
                        .font(.footnote)
                        .foregroundStyle(.red)
                        .padding(.horizontal)
                        .padding(.bottom, 4)
                }
                Divider()
                HStack(alignment: .bottom, spacing: 8) {
                    TextField("メッセージを書く…", text: $draft, axis: .vertical)
                        .textFieldStyle(.roundedBorder)
                        .lineLimit(1...5)
                    Button {
                        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !text.isEmpty else { return }
                        draft = ""
                        Task { await store.say(text) }
                    } label: {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.title2)
                    }
                    .disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                .padding(8)
            }
            .navigationTitle(store.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Circle()
                        .fill(store.reachable ? Color.green : Color.gray)
                        .frame(width: 9, height: 9)
                }
            }
        }
    }

    @ViewBuilder
    private func bubble(_ event: ChatEvent) -> some View {
        if event.role == "user" {
            HStack {
                Spacer(minLength: 48)
                Text(event.text)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color.accentColor.opacity(0.85), in: RoundedRectangle(cornerRadius: 16))
                    .foregroundStyle(.white)
            }
        } else {
            HStack {
                Text(event.text)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color(UIColor.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16))
                    .foregroundStyle(event.role == "error" ? .red : .primary)
                Spacer(minLength: 48)
            }
        }
    }
}
