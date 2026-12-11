# Change bridge address: device E2E

Use a paired app and two addresses for the same gateway, one LAN and one Tailscale. Do not record tokens.
1. In Classic and Experimental Settings, open Change address. Confirm the current address is populated and the token field is blank.
2. Enter an invalid or unreachable address, save, and confirm the error is visible while the previous pairing and address remain intact.
3. Enter a reachable gateway with an incorrect token and confirm authorization failure does not erase the existing token or pairing.
4. Enter the reachable alternate address for the same gateway with the token field blank. Confirm Settings reconnects, loads real bots and conversations, and the new address persists after app restart. Repeat against a gateway using a replacement token, entering that token, and confirm it persists across restart.
5. With Wi-Fi off and Tailscale connected, verify health, a conversation, a streamed reply, and reconnection on the Tailscale address. Switch back to LAN and repeat while on Wi-Fi.
6. Start a reply, change the address, and confirm the gateway does not cancel the remote turn. Record whether the current screen, draft, and open conversation survive the switch.

Record device, app revision, iOS version, actual outcome, and screenshots without tokens or private messages.
