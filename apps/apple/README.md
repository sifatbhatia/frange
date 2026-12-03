# Frange for iPhone and Mac

Open `Frange.xcodeproj` in Xcode 26.5 and choose **Frange iOS** (iOS 17+) or **Frange macOS** (macOS 14+). Both targets use Swift 6 and the local, dependency-free `FrangeKit` package. The shared sounds are bundled directly from the Windows client.

On the Connect screen, choose **Explore demo** to try the app without a bridge. Send a message to try streaming and the work fold, or send “approval” to try a sample approval card. Conversations, bots, agents, and model choices are simulated. Use **Settings → Leave demo** to return to pairing.

For a real bridge, connect to the same network or turn on Tailscale, then enter the bridge address and token, paste the pairing link, or scan its QR code on iOS. Frange checks reachability and authenticates before saving the address and token. It stores the token in Keychain, or in a private app file if a re-signed build lacks the Keychain entitlement. **Settings → Disconnect bridge** clears the saved token.

Run the cross-platform protocol tests with `cd apps/apple/FrangeKit && swift test` from the repository root. Native builds, simulator/device behavior and live bridge behavior require separate verification; see [TODO.md](TODO.md).

To build an unsigned IPA for a signing tool, build the iOS target for `iphoneos` with `CODE_SIGNING_ALLOWED=NO`, then zip the resulting `Frange.app` inside a folder named `Payload`. The user must sign it with their own valid certificate and provisioning profile before installation.
