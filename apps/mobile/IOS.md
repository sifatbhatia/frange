# Interfrange on iPhone, from a Windows PC

Xcode only runs on a Mac, so the iOS app is built in Expo's cloud (EAS). Nothing here needs a Mac.

## 1. Try it today, no Apple account

1. Install **Expo Go** from the App Store.
2. `cd apps/mobile && npx expo start`, then scan the QR code with the iPhone camera.
3. In the app, pair with the bridge: scan the QR the bridge prints, or enter `<pc address>:8787` and the token.
   The phone has to reach the PC: same Wi-Fi, or Tailscale (the bridge prints both addresses).

Expo Go is for trying things. It cannot use every native module the finished app uses, so anything odd there is
worth rechecking in a real build.

## 2. A real build on your iPhone

Needs an **Apple Developer account** (99 USD a year) and a free **Expo account**.

```powershell
cd apps/mobile
npx eas-cli@latest login
npx eas-cli@latest init            # links the project to your Expo account (writes the project id into app.json)
npx eas-cli@latest device:create   # registers your iPhone (opens a link to install a profile)
npx eas-cli@latest build -p ios --profile preview
```

EAS asks you to sign in to Apple once and creates the certificates and provisioning profile for you. When the build
finishes it prints an install link; open it on the iPhone.

## 3. TestFlight and the App Store

```powershell
npx eas-cli@latest build -p ios --profile production
npx eas-cli@latest submit -p ios --latest
```

Then add testers in App Store Connect > TestFlight. The build number increments by itself (`autoIncrement`).

## Facts

- App identifier: `app.frange.mobile` (iOS bundle id and Android package). Change it in `app.json` before the first
  build if you want another; after a build it is tied to the Apple account.
- Pairing links use the `hermescompanion://` scheme; it is internal and can stay.
- Camera and photo permission texts are in `app.json` (plugins). Encryption export compliance is declared `false`.
- Profiles in `eas.json`: `development` (dev client), `preview` (internal install), `production` (store).

## What is not done

- Never run on a real iPhone: pairing by QR, file attach, the camera, the keyboard and safe areas need a pass there.
- The phone app does not yet have steer/redirect while a reply runs, slash commands or the Bots list (the Windows
  app does). The bridge already supports all three.
- No push notifications.
