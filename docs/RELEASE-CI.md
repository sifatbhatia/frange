# Interfrange prereleases

The current release line builds Windows, Android, iOS and web from the **same tag**.
The older SwiftUI Mac and iPhone applications still have their own `apple.yml` checks.
The web archive is the chat client, not the public product site or a server deployment.

## Cutting a release

Before tagging, match `X.Y.Z` across `apps/web/package.json` and its lockfile,
`apps/android/app/build.gradle.kts`, `apps/ios/project.yml` and the Windows
`Package.appxmanifest` (fourth field `.0`). Increment the Android `versionCode` and
iOS `CFBundleVersion`. Check the source tree includes the new client files; ignored
build outputs and local credentials must not be added.

Push only the reviewed tag. This publishes the tagged source and starts the Release
workflow. The final job uses GitHub's built-in `GITHUB_TOKEN` and creates a public
**prerelease** after all four builds pass. No separate site deployment runs.

```sh
git tag v1.2.0
git push origin v1.2.0
```

Retry a failed build from Actions. Release creation never overwrites existing assets.
If the source needs correcting, use a new version instead of moving a published tag.

## What each job produces

| Job | Runner | Tests run first | Asset attached to the release |
| --- | --- | --- | --- |
| `android` | `ubuntu-latest` | Lynx + Gradle unit tests, assemble, lint and asset comparison | `Interfrange-<tag>-android.apk` |
| `windows` | `windows-latest` | .NET 10 Release tests, x64 MSIX without trimming | `Interfrange-<tag>-win-x64.msix` |
| `ios` | `xcode-27` | Lynx tests, XcodeGen, pods, device archive and asset comparison | `Interfrange-<tag>-ios-unsigned.ipa` |
| `web` | `ubuntu-latest` | TypeScript, Vite and headless Chromium with a mock bridge | `Interfrange-<tag>-web.zip` |
| `release` | `ubuntu-latest` | Verify the four archives and web entry point | GitHub prerelease |

`android.yml` and `lynx-ios.yml` run as reusable workflows. Each performs a clean npm
install, typechecks, runs Vitest and compiles `apps/lynx`. Both compare the embedded
resource with the bundle just built. A successful JS build alone is not a native build
or a device test. For non-release builds, use their individual Actions artifacts.

## First-run lessons (v1.1.24 → v1.1.25)

The first tag run (v1.1.24) failed 4 of 5 jobs; all fixed in v1.1.25:

- **`upload-artifact` rejects `..` in paths.** The android job staged the APK at the repo root
  via `../../release-assets` (its run steps default to `apps/android`). Upload paths resolve from
  the workspace root, so the fix stages inside `apps/android/release-assets` and uploads
  `apps/android/release-assets`. Never use relative `..` in an upload/download `path`.
- **Swift argument labels.** `CronContract.mutation(item:action:)` was called without the `item:`
  label in `AutomationView.swift` (2 sites) and `ContractFixtureTests.swift` (3 sites) — written
  on a host with no Apple toolchain, caught by CI.
- **Swift 6 actor isolation.** `async let` closures are nonisolated; the push/backstop loops in
  `WorkspaceView.swift` read MainActor `@State` (`sseDown`, `scenePhase`). They now live in
  explicit `@MainActor` methods, keeping `async let`'s structured cancellation.

## Signing status (read before installing anything)

This pipeline invents no signing and uses no signing secrets. Per ROADMAP, signed releases are a
separate later step ("Windows and Android artifacts must not displace existing checks; signed
releases are separate from local debug/unsigned builds").

- **Android** — the debug APK installs as `app.frange.mobile.lynx`, alongside the regular app.
  Runner debug keys can differ; this is not a signed upgrade channel.
- **Windows** — the MSIX is *unsigned* (`AppxPackageSigningEnabled=false`, as already set in
  `Hermes.csproj`). Windows will not install it until it is signed with a certificate it trusts;
  until then it is a build-verification artifact, not a double-click installer.
- **iPhone** — the unsigned `apps/ios` IPA requires signing and a valid provisioning profile.
  This is not the older `apps/apple` widget build or the Expo IPA.
- **Web** — serve the extracted files from the root of a trusted static origin, not a `file:` URL.
  Do not publish bridge credentials or expose the bridge to the public internet.
