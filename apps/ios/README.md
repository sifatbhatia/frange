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