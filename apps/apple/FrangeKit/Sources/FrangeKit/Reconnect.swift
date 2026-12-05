import Foundation

/// Stream-drop recovery, pure so tests can pin it down. When the network drops out from
/// under a live reply (a Wi-Fi/LTE switch, a tunnel flap) the bridge keeps the turn
/// running; these decide how the client finds it again.
public enum Reconnect {
    /// 1s, 2s, 4s, 8s, 8s, 8s — about half a minute of trying before the error surfaces.
    public static let backoff: [Duration] = [.seconds(1), .seconds(2), .seconds(4), .seconds(8), .seconds(8), .seconds(8)]

    /// Mid-run a thread can have nothing stored yet (ACP transcripts are written when the
    /// turn ends): replacing then would wipe the bubbles already on screen. Only a finished
    /// turn, or stored history that actually has rows, may replace the local transcript.
    public static func shouldReplaceTranscript(running: Bool, messageCount: Int) -> Bool {
        !running || messageCount > 0
    }

    /// True when a dead stream is the transport dying, never the bridge answering: HTTP
    /// statuses and auth failures arrive as the app's BridgeFailure (a plain error enum,
    /// never a URLError, so it matches nothing below), and a RunError the bridge sent is
    /// an event, not an error — neither belongs in a reconnect loop.
    public static func isTransportFailure(_ error: Error) -> Bool {
        if error is CancellationError { return false }
        if let urlError = error as? URLError {
            switch urlError.code {
            case .cancelled, .badURL, .unsupportedURL, .userAuthenticationRequired, .userCancelledAuthentication:
                return false
            default:
                return true
            }
        }
        // Connection resets occasionally surface as raw POSIX errors rather than URLError.
        if (error as NSError).domain == NSPOSIXErrorDomain { return true }
        return false
    }
}
