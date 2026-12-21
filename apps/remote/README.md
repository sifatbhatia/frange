# Pair from anywhere

Optional, off by default. You need a running native Hermes Frange service on
`127.0.0.1:8788` and Node.js 22.19 or newer on the PC. The helper uses the
official OpenTunnel SDK. The separate `opentunnel` CLI is not required.
The public marketing site never proxies a chat or processes an invitation.

## Start from a checkout

From the repository root, in your own terminal:

```powershell
npm --prefix apps/web ci
npm --prefix apps/remote ci
npm --prefix apps/remote test
node apps/remote/dist/remote.mjs --check
```

Tests use loopback fixtures. `--check` checks the live local gateway, including
an authenticated read, and initializes the packaged SDK in memory. Neither
command registers a public address. A passing check does not test the relay.

**Public step:** `node apps/remote/dist/remote.mjs` prompts for `enable`.
Only type it if you want this PC reachable through a public OpenTunnel
hostname. The SDK keeps its own tunnel identity under the `interfrange`
profile. Do not share its files. Only a dedicated device gateway on an
ephemeral loopback port is routed. Never point a tunnel at 8787 or 8788.

In a remote-enabled Windows package use **Settings > Pair from anywhere >
Enable remote access** instead. The package expects Node.js in Program Files.
The CLI and Windows helper have separate lifetimes: use one at a time.

1. Scan the one-use QR within five minutes. On Android or iPhone choose
   **Scan pairing code** (if paired, **More > Change bridge**). With the
   phone camera, choose **Open in Interfrange** for the app or **Request
   access** for this browser. Choose one before requesting access: the
   first claim spends the invitation. Do not share the QR or its screenshot.
2. Enter the six digits shown on your phone on the PC within 90 seconds,
   before the invitation expires. Check that it is your phone. A wrong
   code or `deny` discards the request. `pair` replaces any outstanding code.
3. Keep the helper running. `revoke 1` revokes device 1, including its open
   streams. `stop` closes all grants and the route. Windows has the same
   controls in Settings. Access ends after eight hours at most; after a
   restart scan again. Revoking access does not undo an already accepted job.

## Home Screen

Use the OpenTunnel page from the QR, not the public website. In Safari choose
**Share > Add to Home Screen** and keep **Open as Web App** on. In Android
Chrome choose **Menu > Add to Home screen**. The shortcut opens the clean
origin, never an invitation. Tap **Scan pairing code** there and allow camera
access. The scanner decodes locally and accepts only a code for this same
origin. For a different PC, use the phone camera instead.

Keep remote access enabled while using the shortcut. With the same SDK
profile the helper reuses the public label saved in `opentunnel-route`
under the companion directory. That file is not a credential. The route
is offline when the helper stops and every grant ends. If an older shortcut
points to a retired address or has a cached generic icon, add the new page
again. Regenerate the PNGs with `node scripts/render-brand.mjs --web-only`.

## Scope and limitations

The static phone shell is public. The QR uses a fragment, not a bridge
credential. The phone exchanges it for a claim and then a device grant.
The helper stores grant digests in memory and forwards allowed requests to
the fixed local target. Device access is powerful: it includes reading
conversations and tool results, prompting agents, uploads, Rooms, model
selection, stopping work and answering approvals. It is not read-only.
Raw RPC, bridge pairing, restart, provider administration, browser takeover,
media downloads and terminal control are not forwarded. In a Hermes chat,
`/model`, `/new` and `/clear` still work locally. Other slash commands and
the subagent inspector require a private connection.

The browser keeps the grant in memory; reloading needs a new invitation.
Use the browser if you want to keep a native private pairing unchanged.
In the native client a successful re-pair replaces the saved connection.
Private LAN and Tailscale pairing remain available separately. To test a
real deployment, use cellular with the phone VPN off, then verify a second
device still receives events during revocation. Do not record codes or chats.
