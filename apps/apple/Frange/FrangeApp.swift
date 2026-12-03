import SwiftUI
#if DEBUG
import Foundation
#endif

@main @MainActor
struct FrangeApp: App {
    @State private var pairing: PairingModel
    @State private var settings = SettingsModel()
    #if DEBUG
    @State private var pendingDemoPrompt: String?
    private let demoApproval: Bool
    #endif

    init() {
        let pairing = PairingModel()
        #if DEBUG
        let launch = DebugDemoLaunch(arguments: ProcessInfo.processInfo.arguments)
        if launch.startsDemo { pairing.startDemo() }
        _pendingDemoPrompt = State(initialValue: launch.prompt)
        demoApproval = launch.showApproval
        #endif
        _pairing = State(initialValue: pairing)
    }

    var body: some Scene {
        WindowGroup {
            ZStack {
                Theme.canvas.ignoresSafeArea()
                if let connection = pairing.connection {
                    workspace
                        .id(connection)
                } else {
                    PairingView(model: pairing)
                }
            }
            .preferredColorScheme(.dark)
            .tint(Theme.accent)
            .onOpenURL { pairing.applyLink($0.absoluteString) }
            .onChange(of: pairing.connection) { previous, current in
                if case .bridge = current { settings.play(.connected) }
                else if case .bridge = previous, pairing.error != nil { settings.play(.lost) }
            }
        }
    }

    private var workspace: WorkspaceView {
        #if DEBUG
        var view = WorkspaceView(pairing: pairing, settings: settings)
        view.onChatShown = { chat in
            guard pairing.connection == .demo, let prompt = pendingDemoPrompt else { return }
            pendingDemoPrompt = nil
            chat.sendDemoAtLaunch(prompt, showApproval: demoApproval)
        }
        return view
        #else
        WorkspaceView(pairing: pairing, settings: settings)
        #endif
    }
}

#if DEBUG
private struct DebugDemoLaunch {
    let startsDemo: Bool
    let showApproval: Bool
    let prompt: String?

    init(arguments: [String]) {
        let demoFlag = "-FrangeDemo"
        let sendFlag = "-FrangeDemoSend"
        let approvalFlag = "-FrangeDemoApproval"
        let flags = [demoFlag, sendFlag, approvalFlag]
        let text = arguments.firstIndex(of: sendFlag).flatMap { arguments.dropFirst($0 + 1).first }
            .flatMap { flags.contains($0) || $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
        showApproval = arguments.contains(approvalFlag)
        startsDemo = arguments.contains(demoFlag) || showApproval || text != nil
        prompt = text ?? (showApproval ? "Try an approval" : nil)
    }
}
#endif
