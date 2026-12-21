# Interfrange for iOS (Lynx)

The iOS app is a **thin SwiftUI host for the same ReactLynx bundle Android runs** — one shared
UI codebase, not a parallel native one.

What stays native is only what the bundle cannot do itself:

- `RootShell` — safe-area backdrop following the bundle's own light/dark preference,
  `hc://pair`/`hermescompanion://pair` deep links (with a confirmation before replacing an
  existing bridge pairing), the `interfrange://pair` OpenTunnel handoff,
  and the camera sheet for scanning a pairing code.
- `FrangeHost` (ObjC `LynxModule`) — the bundle's key/value storage (`interfrange.bridge.token`
  in the Keychain, ThisDeviceOnly, no plaintext fallback; URL, last thread and appearance in
  UserDefaults), clipboard copy, the scanner bridge, and the attachment flow.
- `FrangeAttachmentPicker` (ObjC, one per module instance) — camera (`UIImagePickerController`,
  JPEG, camera permission), gallery (`PHPickerViewController` multiselect images/video, no
  full-library permission) and files (`UIDocumentPickerViewController` as copies). Reads and
  uploads are strictly serial off the UI thread, capped at 10 files and the bridge's 25 MB
  upload limit, posted to `/api/uploads` over an ephemeral, redirect- and cookie-less
  `NSURLSession` with the pairing captured at pick time — a re-pair discards the result.
- XElement's `input`/`textarea`/`svg`/`blur-view` components, registered on the Lynx config.

The bridge contract is unchanged. This app is a client of the same private bridge on your PC.

## Requirements

- Xcode with the **iOS 27 SDK**, deployment target iOS 27, CocoaPods 1.11.3+
- Ruby 2.6.10+ for CocoaPods
- Node 20.19+ / 22.12+ for the Lynx bundle
- **User Script Sandboxing = NO** in Build Settings (the Lynx pod needs it off)

## Pairing and settings

Scan a private or OpenTunnel code on the connection screen or from **More >
Change bridge**. The invitation from **Open in Interfrange** is not claimed
until you request access. Approve on the PC. Only a verified connection
replaces the saved pairing. **More** also provides reconnect, diagnostics
against the current PC and a confirmed disconnect.

Private connections offer schedules, board tasks, provider inventory and
default selection, machines, MCP servers and skills. Provider sign-in and key
editing stay on the PC. These administration pages are not available through
OpenTunnel.

## Setup

```bash
cd apps/lynx
npm ci
npm run build                    # or npm run dev for the Rspeedy dev server
cd ../ios
mkdir -p Resources
cp ../lynx/dist/main.lynx.bundle Resources/main.lynx.bundle
xcodegen generate
pod install                      # Lynx, PrimJS, LynxService, XElement, SDWebImage
open FrangeIOS.xcworkspace       # the workspace, not the project
```

The app loads `main.lynx.bundle` from the bundle resources in Release, and from the dev server in
Debug (see `BundleProvider.swift`; when the dev server is unreachable it falls back to the bundled
copy).

The target compiles `AppIcon` from the shared `apps/apple/Frange/Assets.xcassets` catalog.
Regenerate its opaque 1024 px master from `brand/app-icon.svg` with
`node scripts/render-brand.mjs --apple-only` at the repository root. From `apps/ios`,
`python3 check_ipa.py Interfrange-lynx-unsigned.ipa ../lynx/dist/main.lynx.bundle`
checks the top-level app's identity, pairing schemes, camera permission description, primary icon name, nonempty compiled catalog and
exact tested UI **inside the packaged IPA**. It cannot prove the icon renders. After
signing a new build, check the Home Screen and Settings on an iPhone. A previously
installed IPA will not acquire an icon from changes in this checkout.

## Layout

```
apps/ios/
  Podfile
  project.yml                    # XcodeGen spec; QRScanner.swift is referenced from ../apple verbatim
  FrangeIOS/
    App/FrangeApp.swift          # @main, LynxEnv init
    App/RootShell.swift          # single LynxHost, appearance backdrop, pairing links, scan sheet
    Lynx/LynxHost.swift          # LynxView in SwiftUI (UIViewRepresentable), sizing + props
    Lynx/BundleProvider.swift    # LynxTemplateProvider: bundled or dev-server bundle
    Lynx/FrangeHost.h/.m         # ObjC LynxModule: storage, clipboard, scanner, attachments
    Lynx/FrangeAttachmentPicker  # camera/gallery/files picking + serial bridge uploads
    Support/FrangeIOS-Bridging-Header.h
```

## Current state

This shell is written on Windows, where the iOS SDK is unavailable: nothing here is compiled or
verified locally yet. The first CI build (or a Mac `pod install` + build) is the first real check,
and the API details most likely to need adjustment are the XElement header names/registration
selectors and the exact Lynx module callback conventions.

Known parity gaps with the Android host, by design of a first iteration:

- No notification routing, no attention foreground service, no rich-content native cards (markdown
  degrades to formatted text; cards/browser views show an inline fallback).
- Slash commands, steer/redirect, threads/bots/agents browsing, streaming and the theme toggle
  are all shared bundle code and work the same as on Android.
- Freebuff uses a nonpersistent WKWebView with the PC bridge's xterm page and ConPTY session.
  Closing the sheet detaches; Stop ends the process. Requires the bridge's `interfrangeConnect` page.

## CI unsigned IPA

`.github/workflows/lynx-ios.yml` builds the Lynx UI with Node 22, stages
`apps/lynx/dist/main.lynx.bundle` as `apps/ios/Resources/main.lynx.bundle`, generates the
Xcode project from `project.yml`, installs CocoaPods, and archives with signing disabled. XcodeGen
therefore expects the staged resource at `./Resources/main.lynx.bundle` when run from `apps/ios`.
The project is generated in CI; no generated `.xcodeproj` is committed.

Check the **Lynx iOS unsigned IPA** workflow for the exact branch commit, or the
**Release** workflow for a version tag. Download the artifact
**`Interfrange-lynx-unsigned-ipa`** from the completed Actions run; it contains an unsigned IPA
that requires signing before device installation.
