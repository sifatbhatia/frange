# Automatic releases (CI pipeline)

`.github/workflows/release.yml` implements the ROADMAP.md item *"Automatic releases: every tagged
version ships with Windows installer, Mac app, Android APK and iPhone build attached, built and
tested by CI."*

## Cutting a release

Push a version tag and the pipeline runs — nothing else is required, and no secrets are needed
beyond GitHub's built-in `GITHUB_TOKEN`:

```sh
git tag v1.2.0
git push origin v1.2.0
```

Re-running a failed run (Actions tab → Re-run jobs) is safe: if the GitHub release already
exists, the release job re-uploads the assets with `--clobber` instead of failing.

## What each job produces

| Job | Runner | Tests run first | Asset attached to the release |
| --- | --- | --- | --- |
| `android` | `ubuntu-latest` | `:app:testDebugUnitTest` + `:app:lintDebug` | `Interfrange-<tag>-android.apk` (debug APK) |
| `windows` | `windows-latest` | `dotnet test apps/windows.tests` (150 tests, verified locally) | `Interfrange-<tag>-win-x64.msix` (unsigned MSIX) |
| `apple-kit` | `macos-26` | `swift build && swift test` in `apps/apple/FrangeKit` | — (gate only) |
| `macos` | `macos-26` | — | `Interfrange-<tag>-macos.zip` (contains `Frange.app`) |
| `ios` | `macos-26` | — | `Interfrange-<tag>-ios-unsigned.ipa` (widget extension embedded) |
| `release` | `ubuntu-latest` | verifies all four assets exist | creates the GitHub release (`gh release create --prerelease`) |

Details worth knowing:

- **Reused invocations.** Android reuses `android.yml`'s exact Gradle command (Java 21 temurin,
  `gradle/actions/setup-gradle@v4`, `actions/checkout@v4`). The Apple jobs reuse `apple.yml`'s
  newest-Xcode selection, the `Frange macOS` scheme build (`-scheme`, never `-target`, so the local
  FrangeKit package resolves) and `apps/apple/scripts/build-unsigned-ipa.sh` for iOS — the same
  script that fails the build if `PlugIns/FrangeWidgets.appex` is missing. The release workflow
  pins `macos-26` (what `apple.yml` uses) rather than the moving `macos-latest` alias.
- **Windows MSIX** has no pre-existing workflow to copy (there was no Windows CI before this file),
  so it uses the MSBuild packaging targets directly:
  `dotnet build apps/windows/Hermes.csproj -c Release -p:Platform=x64 -r win-x64 -p:WindowsPackageType=MSIX -p:GenerateAppxPackageOnBuild=true -p:AppxPackageSigningEnabled=false -p:PublishTrimmed=false`
  with `actions/setup-dotnet@v4` (.NET 10, matching the `net10.0-windows…` target frameworks).
  `-p:PublishTrimmed=false` is passed explicitly as a guard even though the csproj already sets it:
  trimming crashes the Release app at startup (see `apps/windows/README.md`). This command was run
  locally before being committed here and produced
  `apps/windows/AppPackages/Hermes_<version>_x64_Test/Hermes_<version>_x64.msix` with 0 errors.
  The older local alternative, `winapp package … --generate-cert`, is deliberately *not* used in
  CI: it would publish an MSIX whose dev-certificate private key had to travel with it.
- **Mac app configuration.** The zip contains the `Debug`-configuration unsigned build — the exact
  invocation `apple.yml` compile-checks today. Switching the release artifact to `Release` is a
  one-word change once a signed/notarized Mac release exists (ROADMAP "Next" section).
- **Version numbers are not auto-bumped.** The version inside each artifact still comes from the
  app's own manifest/project settings (e.g. `apps/windows/Package.appxmanifest`), not from the
  git tag; the tag only names the release and the asset files. Syncing them is app-code work and
  deliberately out of scope for this pipeline.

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

- **Android** — the debug APK is signed with the standard debug key and installs as-is.
- **Windows** — the MSIX is *unsigned* (`AppxPackageSigningEnabled=false`, as already set in
  `Hermes.csproj`). Windows will not install it until it is signed with a certificate it trusts;
  until then it is a build-verification artifact, not a double-click installer.
- **Mac** — unsigned `Debug` build; Gatekeeper blocks first launch until you sign it or clear
  quarantine yourself.
- **iPhone** — unsigned IPA (ad-hoc re-signed inside-out by the build script so the embedded
  `FrangeWidgets` extension survives). Sign it with Xcode/a sideloading tool and a valid profile
  for both the app and the widget before installing, per `apps/apple/README.md`.

## Prerelease policy

Releases are created with `--prerelease` until 1.0 verification (pairing, devices, clean-machine
install — ROADMAP "Getting to a solid 1.0") is complete. Dropping `--prerelease` is a one-line
change in the `release` job.

## What was not changed

Existing workflows (`android.yml`, `apple.yml`, `ios-unsigned.yml`, `ios-simulator-smoke.yml`) are
untouched; this file only adds `.github/workflows/release.yml` and this document. The legacy
`ios-unsigned.yml` builds the Expo app in `apps/mobile` and is unrelated to the native Apple app
built here.
