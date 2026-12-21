import SwiftUI

@main
struct FrangeApp: App {
    init() {
        // LynxEnv must exist before any Lynx class is touched. Doing it here (not in a view's
        // onAppear) means the first screen can render a conversation immediately.
        LynxEnv.sharedInstance()
    }

    var body: some Scene {
        WindowGroup {
            RootShell()
        }
    }
}