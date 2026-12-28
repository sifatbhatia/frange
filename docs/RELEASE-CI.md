# Interfrange prereleases

The current release line builds Windows, Android, Lynx iOS, native SwiftUI iOS and macOS, and web from the **same tag**. `v1.1.31` is published as **Version Baseline**.
The web archive is the chat client, not the public product site or a server deployment.

## Cutting a release

For a build-only rehearsal, run **Release** manually on the reviewed ref.
It checks client versions and the web lockfile, tests and builds all clients,
and uploads `verified-packages-<attempt>` containing six archives and
`SHA256SUMS`. Compare the hashes against the run summary. A manual run never signs or creates a release,
including when the selected ref is a tag. GitHub needs the workflow with
`workflow_dispatch` on the default branch before it can offer this control.
Do not push a tag just to test a build.

Before tagging, match `X.Y.Z` across `apps/web/package.json` and its lockfile,
`apps/android/app/build.gradle.kts`, `apps/ios/project.yml` and the Windows
`Package.appxmanifest` (fourth field `.0`). Set `MARKETING_VERSION` for the SwiftUI app, macOS app and widget. Increment Android `versionCode`, Lynx iOS `CFBundleVersion` and native Apple `CURRENT_PROJECT_VERSION`. Check the source tree includes the new client files; ignored
build outputs and local credentials must not be added.

Confirm Windows distribution signing is configured before pushing a reviewed
tag. A tag publishes the tagged source immediately and starts the Release
workflow. The final job uses GitHub's built-in `GITHUB_TOKEN` to create a public
**prerelease** only after signing and package verification both succeed.
Manual runs label the review-only MSIX `-unsigned` and never publish it.

The `static-site` artifact contains `site.zip` for separate review. This includes
the homepage, guide, web pairing client and hosting headers, not the device
gateway. The workflow never deploys it or attaches it to the prerelease.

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
| `windows` | `windows-latest` | .NET 10 Release tests, loopback device pairing, untrimmed MSIX and embedded helper comparison | `Interfrange-<tag>-win-x64.msix` after signing |
| `ios` | `xcode-27` | Lynx tests, XcodeGen, pods, device archive, IPA icon and UI checks | `Interfrange-<tag>-ios-unsigned.ipa` |
| `apple` | `macos-26` | FrangeKit tests, SwiftUI iPhone and Mac builds, native iPhone simulator fixture | `Interfrange-<tag>-ios-native-unsigned.ipa` and `Interfrange-<tag>-macos-unsigned.zip` |
| `web` | `ubuntu-latest` | TypeScript, Vite and headless Chromium with a mock bridge | `Interfrange-<tag>-web.zip` |
| `verify` | `ubuntu-latest` | Compare phone bundles, check all six archives and web entry point, hash final packages | `SHA256SUMS` |
| `release` | `ubuntu-latest` | Download the verified artifact by ID and check its hashes (tag push only) | GitHub prerelease |

Release runs install, typecheck, test and compile `apps/lynx` once in `mobile`.
`android.yml` and `lynx-ios.yml` download that exact artifact by ID. On standalone
runs each builds its own bundle instead. Both compare the embedded resource with
the input; `verify` compares the APK and IPA payloads byte for byte on both manual and tag runs.
Release builds also check the identifier and version inside the APK, IPA and MSIX
against the expected app identity and version, rather than trusting filenames.
The [IPA check](../apps/ios/check_ipa.py) reads the packaged app's identifier,
primary icon name, compiled catalog and UI payload. A passing check does not
verify the rendered icon. Check Home Screen and Settings on a signed device build.
For non-release builds, use the individual Actions artifacts.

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

All builds produce unsigned or debug artifacts first. Windows distribution
signing is a separate, required job after all client builds succeed on a tag.

- **Android** — the debug APK installs as `app.frange.mobile.lynx`, alongside the regular app.
  Runner debug keys can differ; this is not a signed upgrade channel.
- **Windows** — by default the MSIX is *unsigned* (`AppxPackageSigningEnabled=false`, as already set in
  `Hermes.csproj`). Windows will not install it until it is signed with a certificate it trusts;
  until then it is a build-verification artifact, not a double-click installer.
- **iPhone** — the unsigned `apps/ios` IPA requires signing and a valid provisioning profile.
  This is not the older `apps/apple` widget build or the Expo IPA.
- **Web** — serve the extracted files from the root of a trusted static origin, not a `file:` URL.
  Do not publish bridge credentials or expose the bridge to the public internet.

## Windows distribution signing

1. Use a validated Microsoft Artifact Signing public trust profile. Its certificate subject
   must exactly match the manifest Publisher (currently `CN=Frange`). Changing Publisher
   changes package identity: plan migration and upgrade testing before changing it.
2. Protect a `windows-signing` GitHub environment with release tag rules and required
   reviewers. Configure a federated Azure identity for that repository and environment,
   granting only the Certificate Profile Signer role on the intended profile. See
   [the action's OIDC setup](https://github.com/Azure/artifact-signing-action/blob/main/docs/OIDC.md).
3. Set environment secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`
   and environment variables `SIGNING_ENDPOINT`, `SIGNING_ACCOUNT`, `SIGNING_PROFILE`.
   No PFX, private key or client password goes in Git or a build job.
4. Set the **repository** variable `WINDOWS_SIGNING` to `true` only when ready.
   On a tag push the signing job downloads only the tested MSIX and verifies trust and
   timestamp with SignTool. A failed, skipped or cancelled required signing job blocks
   publication. An unset variable or any value other than `true` fails tag
   validation. Use a manual run for unsigned verification builds.
