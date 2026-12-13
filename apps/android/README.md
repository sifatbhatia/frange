# Interfrange for Android

Interfrange is a native Kotlin + Jetpack Compose client for Hermes Agent. It connects to the Interfrange bridge on your PC or another machine running Hermes; it does not run Hermes locally on the phone.

## Requirements and setup

- **Development:** Android SDK (compileSdk 37) with a JDK that Gradle supports (JDK 21+ works; JDK 25 was used during the port). Clone the whole repository: the app bundles sounds from `apps/windows/Assets/Sounds` (copied into `app/src/main/res/raw`).
- **Target:** Android 9 (API 28) or later.
- **Bridge:** Start the bridge from Interfrange for Windows, or run `pnpm start` from this repository on the Hermes host. See the [root README](../../README.md#run-from-source) for host setup.

Create `apps/android/local.properties` (gitignored) pointing at your SDK:

```properties
sdk.dir=C:/Users/<you>/AppData/Local/Android/Sdk
```

Then build and install from `apps/android`:

```bat
gradlew.bat :app:assembleDebug
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

## Pair with your bridge

1. Put the phone on the same network as the bridge host, or connect both to the same [Tailscale](https://tailscale.com) network. Allow inbound TCP port 8787 on the host firewall for that network. Don't forward it to the public internet.
2. On **Connect**, choose **Scan QR** and point at the bridge's pairing QR, paste its pairing link and tap **Use pairing link**, or enter the host and token manually. Examples: `192.168.1.50:8787` on local Wi-Fi or the host's Tailscale IP or MagicDNS name with port `8787`. Don't use `localhost` on the phone to reach your PC.
3. Tap **Connect**. Allow camera access if scanning. Interfrange checks reachability (`/health`) and authenticates before saving the connection.

You can also open a `hermescompanion://pair?host=…&token=…` or `hc://pair?…` link on the phone (for example via `adb shell am start -a android.intent.action.VIEW -d '<link>' app.frange.mobile`); the app picks it up through its intent filters.

Interfrange stores the bridge token in the Android Keystore: an AES/GCM key encrypts the token, and the ciphertext lives in private shared preferences that are excluded from backups (`allowBackup=false` plus a data-extraction rule). **Settings → Disconnect bridge** clears the saved token. **Settings → Change address or token** verifies a replacement address + token before replacing the current pairing; leave **New token** blank to keep the current token, and no separate disconnect is required. Failed checks leave existing pairing unchanged. Treat the pairing QR, link, and token like a password.

The bridge is plain HTTP on your LAN or Tailscale network, so the app's network security config permits cleartext as its base configuration. Pair only networks you trust.

## Features

- Stream Hermes and supported coding-agent replies; open and search history, switch bots, and reopen agent threads.
- Inspect tool calls and reasoning, respond to approvals and questions, and stop or steer an active turn.
- Pick Hermes models, use slash commands, and add photos or files (up to 25 MB, base64 upload like the other clients).
- Configure supported providers + API keys + fallbacks; add/edit custom OpenAI-compatible endpoints with validated HTTP(S) URLs, automatic naming, discovered models, originalName retained on edit, and no key echo. Custom endpoints require a native Hermes version exposing `name` + `originalName` + `base_url` + `api_key` + model discovery on `/api/providers/custom`.
- Rename eligible saved conversations with revision/generation conflict handling; **Bot Chat**, coding-agent, local-draft and unknown-title sessions are excluded.
- Read and copy Markdown and code. Interactive generated cards and HTML/SVG previews use a restricted WebView (no file or content access, external links open the browser); the app interface is native Compose. Inline and delivered media use authenticated `frange-media` delivery when supplied by Hermes/coding agents.
- Configure sounds in Settings; sending and prompt responses also vibrate like iOS haptics.
- Rotate the phone mid-run: the stream lives in a `ViewModel` scope, so it survives configuration changes.
- A 401 from the bridge takes you back to the pairing screen, same as the other clients.
- **Experimental UI** (Settings → Interface, off by default): a redesigned shell — real Interfrange emblem and quiet wordmark header with the settings gear, existing screens embedded in one large rounded card, and a **Material 3 Expressive** `HorizontalFloatingToolbar` + `ToggleButton` tabs (Bots / Chats / Automations) with expressive motion/shape states. The toolbar slides out of the way while the keyboard is open. `MaterialExpressiveTheme` + `MotionScheme.expressive()` applies Material 3 Expressive theming inside Experimental only; Classic remains available. The redesign is navigation chrome only; screens inside it retain classic functionality.
- **Lynx UI (experimental)** (Settings → Interface): opens the shared Lynx UI bundle in a native LynxView. Build `apps/lynx` first (`npm run build` there); Gradle copies `apps/lynx/dist/main.lynx.bundle` to the APK as `main.lynx`. The copy is refreshed on each Android pre-build. If the source bundle is absent, the Android build still succeeds and the host shows “UI bundle not built.”

### Lynx bundle contract

The Android host uses Lynx 4.2.0 and PrimJS 4.2.1. `FrangeApplication` initializes LynxEnv and the documented image, log, and HTTP services. `LynxBundleTemplateProvider` reads `main.lynx` from APK assets. The experimental route is independent of the existing Compose UI; the current shared bundle must be produced by the `apps/lynx` build before packaging to render a UI.

The spinner is the Interfrange three-by-three block animation; it renders statically when system animations are disabled (`ANIMATOR_DURATION_SCALE == 0`).

## Layout and testing

| Path | Purpose |
| --- | --- |
| `app/src/main/java/app/frange/` | Compose screens, observable stores, OkHttp/SSE bridge client |
| `app/src/main/java/app/frange/kit/` | Dependency-free protocol types, SSE framing, transcript and Markdown parsing |
| `app/src/test/java/app/frange/kit/` | JVM unit tests for the protocol layer (a port of the FrangeKit Swift tests plus extra SSE split-chunk cases) |

```bat
gradlew.bat :app:testDebugUnitTest   :: protocol tests
gradlew.bat :app:assembleDebug       :: debug APK
gradlew.bat :app:lintDebug           :: lint (reports under app/build/reports)
```

To smoke-test the app, pair against a live bridge, send a message, try a turn with an approval, and exercise Stop, model switching, attachments, and slash commands. The unit tests do not exercise UI or live bridge behaviour; device verification for this revision is listed in the section below.

## What's verified and what's not

- **Verified on this revision:** unit tests, debug build, and lint all pass (`BUILD SUCCESSFUL`).
- **Pending:** live pairing, streaming, and the full interaction checklist on a physical phone.
- **Not ported yet:** the iOS Live Activity (an Android equivalent — a persistent notification — is planned separately).
