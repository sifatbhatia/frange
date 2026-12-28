#if DEBUG && os(iOS) && targetEnvironment(simulator)
import Foundation
import FrangeKit
import SwiftUI

/// Run against the isolated loopback fixture only when explicitly launched by CI.
struct SimulatorChat: View {
    let settings: SettingsModel
    @State private var model: ChatModel?

    var body: some View {
        Group {
            if let model {
                ChatView(model: model, settings: settings)
            } else {
                ProgressView()
            }
        }
        .task {
            do {
                try await exerciseChat()
            } catch {
                try? Data(error.localizedDescription.utf8).write(to: URL.documentsDirectory.appending(path: "failed"))
            }
        }
    }

    private func mark(_ stage: String) throws {
        try Data(stage.utf8).write(to: URL.documentsDirectory.appending(path: stage))
    }

    private func exerciseChat() async throws {
        guard let pairing = Pairing.parse("hc://pair?host=127.0.0.1:18789&token=simulator") else {
            throw BridgeFailure.invalidResponse
        }
        let client = BridgeClient(pairing: pairing)
        let chat = ChatModel(client: client, settings: settings)
        model = chat
        await chat.open(.session(id: "demo", title: "Example"))
        guard await client.recentHistory.preview("demo")?.count == 60 else {
            throw BridgeFailure.invalidResponse
        }
        for _ in 0..<4 { await chat.loadOlder() }
        guard chat.transcript.items.count == 260, !chat.hasOlderHistory else {
            throw BridgeFailure.invalidResponse
        }
        chat.add(try Attachment.make(name: "sample.txt", mimeType: "text/plain", data: Data("test".utf8)))
        chat.draft = "Check the attachment"
        await chat.send()
        // The first stream disappears before its acknowledgement reaches the client.
        for _ in 0..<40 where chat.isRunning {
            try await Task.sleep(for: .milliseconds(250))
        }
        guard chat.draft == "Check the attachment", chat.attachments.count == 1, chat.error != nil else {
            throw BridgeFailure.failed("The unacknowledged send did not restore its draft and attachment.")
        }
        await chat.send()
        for _ in 0..<120 {
            try await Task.sleep(for: .milliseconds(250))
            let prompts = chat.transcript.items.compactMap { item -> Prompt? in
                if case let .prompt(prompt) = item.content, prompt.isOpen { return prompt }
                return nil
            }
            if let prompt = prompts.first {
                let hasErrorNote = chat.transcript.items.contains {
                    if case .note(_, true) = $0.content { return true }
                    return false
                }
                guard prompts.count == 1, prompt.generation == 9, chat.error == nil, !hasErrorNote else {
                    throw BridgeFailure.invalidResponse
                }
                try mark("approval")
                try await Task.sleep(for: .seconds(5))
                await chat.respond(prompt, value: "deny")
            }
            if !chat.isRunning {
                let replies = chat.transcript.items.filter {
                    if case let .assistant(text, _) = $0.content { return text == "Request declined" }
                    return false
                }
                guard replies.count == 1, chat.transcript.items.count == 261, !chat.hasOlderHistory else { throw BridgeFailure.invalidResponse }
                chat.draft = "Shorter please"
                await chat.refreshRemoteActivity()
                guard chat.isRunning, chat.draft == "Shorter please" else { throw BridgeFailure.invalidResponse }
                await chat.send()
                guard chat.lastSteer != nil, chat.draft.isEmpty else { throw BridgeFailure.invalidResponse }
                await chat.stop()
                guard !chat.isRunning, chat.error == nil else { throw BridgeFailure.invalidResponse }
                try mark("passed")
                return
            }
        }
        throw URLError(.timedOut)
    }
}
#endif
