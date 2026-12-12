# iPhone navigation and model selection behavioral repros

Status: written before implementation; not yet run on an iPhone or simulator.

Use a paired gateway with at least two saved conversations and two available models. Run each case in Classic and Experimental UI, on the same build. Record iOS version, build, route (local or Tailscale), screen recording, and results. Repeat model selection once on each connection if both are available.

1. Open Experimental UI, dismiss the keyboard, and tap Bots, Chats, Automations, Settings, then Chats. Each destination must open immediately and stay selected. Tap Search and dismiss it; navigation must remain usable. Repeat after opening a conversation and after dismissing the keyboard.
2. Open conversation A, edge-swipe back to its list, then tap conversation B. Confirm B opens and its title and messages appear. Record this separately from the Back-button case.
3. Open conversation A, tap the navigation Back button, then tap conversation B. Confirm B opens and its title and messages appear. Repeat both cases by reopening A. No taps should be lost or require switching tabs.
4. Open the model picker, select a different available model, and wait for the picker to close. The composer must show the chosen model. Reopen the picker and confirm the selection, send a turn, and verify the gateway reports the chosen model for that conversation. Reopen the conversation and confirm persistence. Test a failed or disconnected request: the picker must remain open and show the error, without claiming success.
5. Toggle Experimental UI on and off while a conversation is open. Its active conversation and content should remain available, without creating a new thread. Run the navigation cases again after toggling.

Capture the screen recording and an evidence note containing the build revision, steps, connection, actual outcome, and gateway model confirmation. Never include credentials or conversation content in shared artifacts.

6. Open a PDF or other file preview from a file chip, then close it using Done. Open a video file preview and a Markdown media link preview, and close each using Done. Repeat with swipe-to-dismiss where the presentation supports it. After each dismissal, return from conversation A to the list and open conversation B, verifying its title and messages. Also open an image and embedded HTML preview, confirm an explicit close path for each, and verify navigation remains usable afterward.
