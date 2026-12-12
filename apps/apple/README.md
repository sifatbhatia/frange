# Interfrange for iPhone and Mac

Interfrange is a native SwiftUI client for Hermes Agent. It connects to the Interfrange bridge on your Windows PC or another machine running Hermes; it does not run Hermes locally on your iPhone or Mac.

## Requirements and setup

- **Development:** Xcode 26.5 (Swift 6), on a Mac that supports that Xcode version. Clone the whole repository: both Apple targets bundle sounds from `apps/windows/Assets/Sounds`.
- **Targets:** Frange iOS requires iOS or iPadOS 17 or later; Frange macOS requires macOS 14 or later.
- **Bridge:** Start the bridge from Interfrange for Windows, or run `pnpm start` from this repository on the Hermes host. See the [root README](../../README.md#run-from-source) for host setup.

Open `apps/apple/Frange.xcodeproj`. Choose **Frange iOS** and an iPhone simulator or paired device, or **Frange macOS** and **My Mac**; select **Product → Run**. For a physical iPhone, select your development team for both **Frange iOS** and **FrangeWidgets** under **Signing & Capabilities**. If you change the app bundle ID, keep the extension's ID prefixed by the app's new ID (for example, `your.app` and `your.app.widgets`).

## Pair with your bridge

1. Put the iPhone or Mac on the same network as the bridge host, or connect both to the same [Tailscale](https://tailscale.com) network. Allow inbound TCP port 8787 on the host firewall for that network. Don't forward it to the public internet.
2. On **Connect**, choose **Scan QR** on iOS and point at the bridge's pairing QR, paste its pairing link and tap **Use pairing link**, or enter the host and token manually. Examples: `192.168.1.50:8787` on local Wi-Fi or the host's Tailscale IP or MagicDNS name with port `8787`. Don't use `localhost` on the phone to reach your PC.
3. Tap **Connect**. Allow local network access and, if scanning, camera access. Interfrange checks reachability and authenticates before saving the connection.

Interfrange stores the bridge token in Keychain by default, with a private app-file fallback if a re-signed build lacks the entitlement. **Settings → Disconnect bridge** clears the saved token. **Settings → Change address or token** verifies a replacement address + token before replacing the current pairing; leave **New token** blank to keep the current token, and no separate disconnect is required. Failed checks leave existing pairing unchanged. Treat the pairing QR, link, and token like a password.

## Features

- Stream Hermes and supported coding-agent replies; open and search history, switch bots, and reopen agent threads.
- Inspect tool calls and reasoning, respond to approvals and questions, and stop or steer an active turn.
- Pick Hermes models, use slash commands, and add photos or files where supported. Model picker selections persist per conversation and are used on send.
- Configure supported providers + API keys + fallbacks; add/edit custom OpenAI-compatible endpoints with validated HTTP(S) URLs, automatic naming + collision handling, discovered/configured models, originalName retained on edit, and no key echo. Requires native Hermes custom-provider support.
- Rename eligible saved conversations with revision/generation conflict refresh; **Bot Chat**, coding-agent, local-draft and unknown-title sessions are excluded.
- Read and copy Markdown and code. Interactive generated cards and HTML/SVG previews use restricted WebKit; the app interface is native SwiftUI.
- Classic remains the default; Experimental UI stays opt-in where exposed. Navigation, preview dismissal + keyboard recovery, native glass/spacing and experimental animation/Live Activity rendering require current Apple-host + device verification.
- Configure sounds in Settings. iOS also uses haptics for sending and responding to prompts.

### Dynamic Island and Lock Screen

On iOS, Interfrange starts a Live Activity when a run starts (or when you open a conversation that is already running) — for Hermes threads and coding-agent threads alike. The compact view shows the Interfrange emblem plus an elapsed clock; when a run needs you (an approval or a question) the clock is replaced by a raised-hand glyph and the island expands with an alert so the screen lights up. Expanded and Lock Screen views show the live thread title (updated when Hermes renames it), the agent name for agent threads, the elapsed clock, and the current phase — Thinking, Replying, Running a tool, Needs your approval / Has a question (with an "Open Interfrange to answer" hint), Done, Error, or Stopped. Finishing shows the final state for four minutes with the clock frozen at the total duration; Stop dismisses immediately. The system must allow Live Activities for Interfrange.

Treat the Lock Screen as visible to others: the activity can show the conversation title and tool name. Updates are local to the app, not push-driven; iOS may suspend the app in the background and delay subsequent updates. The macOS build does not use ActivityKit.

## Unsigned IPA and sideloading

On a Mac with Xcode installed, run from the repository root:

```sh
apps/apple/scripts/build-unsigned-ipa.sh /absolute/path/Interfrange-unsigned.ipa
unzip -l /absolute/path/Interfrange-unsigned.ipa | grep 'Payload/Frange.app/PlugIns/FrangeWidgets.appex'
```

The IPA is **not installable unsigned**. Use Xcode with a development team, or a trusted signing tool and valid profiles that can sign both the app and its embedded widget extension. A signer that strips the extension will remove Live Activities. Enable **Developer Mode** on the iPhone if prompted; development provisioning can expire.

## Layout and testing

| Path | Purpose |
| --- | --- |
| `Interfrange/` | Shared iOS/macOS SwiftUI screens, observable stores, and URLSession bridge client |
| `FrangeKit/` | Dependency-free protocol types, SSE framing, transcript and Markdown parsing, and tests |
| `FrangeWidgets/` | iOS WidgetKit extension and ActivityKit attributes shared with the iOS app |
| `scripts/build-unsigned-ipa.sh` | Device build and unsigned IPA packaging |

Run `swift build && swift test` in `apps/apple/FrangeKit` on Linux or macOS. To smoke-test the app, run both Xcode targets, pair against a live bridge, send a message, and try a turn with an approval. On a Dynamic Island iPhone, expand the activity, check the Lock Screen, and verify dismissal after finish, error, and Stop. Test the signed IPA separately if that is how you will distribute it.

Native build, device layout, accessibility, signed-extension installation, and end-to-end bridge checks for this revision are tracked in [TODO.md](TODO.md); the package tests do not exercise them.
