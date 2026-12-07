import FrangeKit
import SwiftUI

/// Settings' "Refresh a chat's tools and prompt": pick a chat, choose what to reload,
/// confirm the cache cost. Per-chat needs are covered by the /refresh slash command;
/// this is the maintenance surface so the composer stays clean.
struct RefreshRuntimeView: View {
    private static let costCopy = "This costs one cache-breaking turn: the next reply re-reads the tools and prompt from scratch."

    @Environment(\.dismiss) private var dismiss
    let client: BridgeClient
    @State private var threads: [ThreadRecord]?
    @State private var loadNote = ""
    @State private var picked: String?
    @State private var mode = "mcp"
    @State private var busy = false
    @State private var error = ""
    @State private var done = ""
    @State private var consentMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                if !done.isEmpty {
                    Section {
                        Text(done).foregroundStyle(Theme.accent)
                    }
                }
                Section("Chat") {
                    if !loadNote.isEmpty {
                        Text(loadNote).foregroundStyle(Theme.textDim)
                    } else if let threads, threads.isEmpty {
                        Text("No Hermes chats yet.").foregroundStyle(Theme.textDim)
                    } else if let threads {
                        ForEach(Array(threads.enumerated()), id: \.offset) { _, thread in
                            if let id = thread.threadId {
                                Button { picked = id } label: {
                                    HStack {
                                        Text(thread.title?.isEmpty == false ? thread.title! : id)
                                            .foregroundStyle(picked == id ? Theme.accent : Theme.text)
                                            .lineLimit(1)
                                        Spacer()
                                        if picked == id { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                                    }
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    } else {
                        Text("Loading…").foregroundStyle(Theme.textDim)
                    }
                }
                Section("Reload") {
                    ForEach([("mcp", "MCP tools"), ("prompt", "System prompt"), ("both", "Both")], id: \.0) { value, label in
                        Button { mode = value } label: {
                            HStack {
                                Text(label).foregroundStyle(Theme.text)
                                Spacer()
                                if mode == value { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                    Text(Self.costCopy).font(.caption).foregroundStyle(Theme.textDim)
                    if !error.isEmpty { Text(error).font(.caption).foregroundStyle(Theme.error) }
                }
            }
            .scrollContentBackground(.hidden)
            .padding()
            .background { Theme.canvas.ignoresSafeArea() }
            .navigationTitle("Refresh Runtime")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Refreshing…" : "Refresh") { run(confirm: false) }
                        .disabled(busy || picked == nil)
                }
            }
            #if os(iOS)
            .toolbarBackground(Theme.sidebar, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .presentationBackground(Theme.canvas)
            #endif
        }
        .background { Theme.canvas.ignoresSafeArea() }
        #if os(macOS)
        .frame(minWidth: 380, minHeight: 420)
        #endif
        .task { await load() }
        .alert("Reload MCP for every chat?", isPresented: consentPresented, presenting: consentMessage) { _ in
            Button("Reload") { run(confirm: true) }
            Button("Cancel", role: .cancel) { consentMessage = nil }
        } message: { message in
            Text("\(message) \(Self.costCopy)")
        }
    }

    private var consentPresented: Binding<Bool> {
        Binding(get: { consentMessage != nil }, set: { if !$0 { consentMessage = nil } })
    }

    private func load() async {
        do {
            let response = try await client.threads()
            threads = (response.threads ?? [])
                .filter { $0.agent == nil }
                .sorted { ($0.updatedAt ?? 0) > ($1.updatedAt ?? 0) }
                .prefix(30)
                .map { $0 }
        } catch {
            loadNote = "Couldn't load chats — \(BridgeFailure.friendly(error, host: client.host))"
        }
    }

    private func run(confirm: Bool) {
        guard let threadId = picked else { return }
        busy = true
        error = ""
        Task {
            defer { busy = false }
            do {
                let result = try await client.refreshRuntime(threadId: threadId, mode: mode, confirm: confirm)
                if result?["consentRequired"]?.bool == true, !confirm {
                    consentMessage = result?["warnings"]?.array?.first?.string ?? "Reloading MCP refreshes every chat of this profile."
                } else if result?["ok"]?.bool == true {
                    done = result?["summary"]?.string ?? "Runtime refreshed — \(Self.costCopy)"
                } else {
                    error = result?["summary"]?.string ?? "The bridge did not refresh the runtime."
                }
            } catch {
                self.error = BridgeFailure.friendly(error, host: client.host)
            }
        }
    }
}
