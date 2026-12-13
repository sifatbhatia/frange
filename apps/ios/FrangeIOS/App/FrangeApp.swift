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
                // The app is a client of one private bridge; it has no business following the
                // system's light/dark switch into a different visual identity.
                .preferredColorScheme(.dark)
        }
    }
}