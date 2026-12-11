# iPhone behavior reproduction

Run on an iPhone or iOS simulator paired with an isolated gateway, with at least two stored chats and two available models. Record OS version, build, connection type, layout, screenshots, and gateway thread/model identifiers in a local test artifact. Repeat each case with Experimental UI off and on.

1. Tap every root destination, then return to Chats. Confirm each destination responds to one tap and displays its real content. In Classic, use the existing sidebar and toolbar equivalents.
2. Open chat A, swipe from the left edge to return, then open chat B. Confirm B's title and messages appear. Repeat using the Back button instead of the gesture, then repeat opening A again.
3. Open the model chooser, search for a model, select it, reopen the chooser, and confirm it remains selected. Send a turn and inspect the thread's reported model in the gateway. Repeat on local Wi-Fi and Tailscale when both are available; capture any error verbatim.
4. Toggle Experimental UI while a chat is open, confirm the conversation remains accessible, then toggle back. Check keyboard clearance and capture both shells against the supplied references.

Do not treat source inspection, syntax parsing, or a CI compile as device verification. Do not send private prompts or include credentials in the artifact.
