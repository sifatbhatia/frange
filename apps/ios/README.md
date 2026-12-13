# Interfrange for iOS (Lynx)

The iOS app is a **native SwiftUI shell around a ReactLynx UI**.

Why split it that way:

- Liquid Glass is a native material. `glassEffect(_:in:)`, `GlassEffectContainer` and
  `.buttonStyle(.glass)` render on-device from the system's own materials; a web-style renderer can
  only fake it. So the tab bar, navigation, sheets and the composer's floating bar are SwiftUI.
- Everything that is *conversation* — transcript, tool cards, prompts, the model menu — is
  ReactLynx, rendered in a `LynxView`, so it is one codebase with Android and Windows instead of
  three.

The bridge contract is unchanged. This app is a client of the same private bridge on your PC.

## Requirements

- Xcode with the **iOS 27 SDK**, deployment target iOS 27 (Liquid Glass), CocoaPods 1.11.3+
- Ruby 2.6.10+ for CocoaPods
- Node 20.19+ / 22.12+ for the Lynx bundle
- **User Script Sandboxing = NO** in Build Settings (the Lynx pod needs it off)

## Setup

```bash
cd apps/ios
pod install                      # Lynx, PrimJS, LynxService, SDWebImage
open FrangeIOS.xcworkspace       # the workspace, not the project
```

Build the UI bundle (from `apps/lynx`):

```bash
pnpm install
pnpm dev                         # Rspeedy dev server; prints the bundle URL
```

The app loads `main.lynx.bundle` from the bundle resources in Release, and from the dev server in
Debug (see `BundleProvider.swift`).

## Layout

```
apps/ios/
  Podfile
  FrangeIOS/
    App/FrangeApp.swift          # @main, LynxEnv init
    App/RootShell.swift          # the Liquid Glass chrome: tabs, glass bars
    Lynx/LynxHost.swift          # LynxView in SwiftUI (UIViewRepresentable)
    Lynx/BundleProvider.swift    # LynxTemplateProvider: bundled or dev-server bundle
    Support/FrangeIOS-Bridging-Header.h
```

## Current state

Scaffold only — it does not build yet, and that is deliberate: this was written on Windows, where
the iOS SDK is unavailable, so nothing here is compiled or verified. The Apple CI workflow is the
first real check.

Order of work (see `docs/LYNX-REWRITE-SCOPE.md`):

1. Get this host to launch and render a Lynx "hello" bundle (proves pods, bridging header, sizing).
2. Then the M0 spike: `EventSource` against a real bridge, with the token question answered.
3. Only then does chrome get built out — a beautiful empty shell is worth nothing if the
   conversation cannot stream into it.

## CI unsigned IPA

`.github/workflows/lynx-ios.yml` builds the Lynx UI with Node 22, stages
`apps/lynx/dist/main.lynx.bundle` as `apps/ios/Resources/main.lynx.bundle`, generates the
Xcode project from `project.yml`, installs CocoaPods, and archives with signing disabled. XcodeGen
therefore expects the staged resource at `./Resources/main.lynx.bundle` when run from `apps/ios`.
The project is generated in CI; no generated `.xcodeproj` is committed.

Run it from **Actions → Lynx iOS unsigned IPA → Run workflow**. The workflow selects the newest
installed Xcode and prints its version and SDK list. The deployment-target input defaults to
`27.0`; it is not automatically lowered if the runner lacks that SDK. Pushes touching `apps/ios`,
`apps/lynx`, or the workflow run it automatically.

Download the artifact **`Interfrange-lynx-unsigned-ipa`** from the completed Actions run. It contains
an unsigned `Interfrange-lynx-unsigned.ipa`; it requires signing before device installation.
The runner-images documentation currently lists the `xcode-27` hosted runner and iOS 27 SDKs:
https://github.com/actions/runner-images/blob/main/images/macos/xcode-27-arm64-Readme.md .
The project has never compiled locally (this workspace is Windows-only). First-run risks include
the bridging-header path, whether CocoaPods exposes Lynx headers/modules as expected, iOS 27 SDK
availability in the selected image, and confirming the resource is embedded under the exact
`main.lynx.bundle` name.

### Dependency and runner checks (2026-12-13)

The runner-images README lists `xcode-27` as a hosted macOS runner. Its image software page lists
Xcode 27.2 and `iphoneos27.0`, `iphoneos27.1`, and `iphoneos27.2`, so the required iOS 27 SDK is
documented as available. CI still selects the newest installed Xcode and prints `xcodebuild -version`
and `xcodebuild -showsdks` because image contents can change.

Pod version checks used the lynx-family Specs GitHub API and its raw podspecs. Lynx 4.2.0 and
LynxService 4.2.0 exist, but PrimJS 4.2.0 does not: the published PrimJS versions include
4.2.2-alpha.1, 4.3.0, and newer alpha versions. Accordingly `Podfile` pins PrimJS separately to
4.2.2-alpha.1. This is an available 4.2-line spec, but its compatibility with Lynx 4.2.0 is
unverified until `pod install` and the first CI compile; it intentionally does not claim all three
components share an identical version.

Evidence:
- https://github.com/actions/runner-images (available image labels)
- https://github.com/actions/runner-images/blob/main/images/macos/xcode-27-arm64-Readme.md
- https://github.com/lynx-family/Specs (the custom Specs source is required by the Podfile)
- https://api.github.com/repos/lynx-family/Specs/contents/Lynx?ref=master
- https://api.github.com/repos/lynx-family/Specs/contents/LynxService?ref=master
- https://api.github.com/repos/lynx-family/Specs/contents/PrimJS?ref=master
- https://raw.githubusercontent.com/lynx-family/Specs/master/Lynx/4.2.0/Lynx.podspec.json
