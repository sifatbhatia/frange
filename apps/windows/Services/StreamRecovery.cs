using System.Net.Sockets;

namespace Hermes.Services;

/// <summary>
/// Stream-drop recovery, pure so tests can pin it down. When the network drops out from
/// under a live reply the bridge keeps the turn running; these decide how the client
/// finds it again. HTTP answers are never transport failures: the bridge client raises
/// those as BridgeException, which matches nothing below.
/// </summary>
public static class StreamRecovery
{
    /// <summary>1s, 2s, 4s, 8s, 8s, 8s — about half a minute of trying before the error surfaces.</summary>
    public static readonly int[] BackoffMs = [1000, 2000, 4000, 8000, 8000, 8000];

    /// <summary>
    /// Mid-run a thread can have nothing stored yet (ACP transcripts are written when the
    /// turn ends): replacing then would wipe the bubbles already on screen. Only a finished
    /// turn, or stored history that actually has rows, may replace the local transcript.
    /// </summary>
    public static bool ShouldReplaceTranscript(bool running, int messageCount) => !running || messageCount > 0;

    public static bool IsTransportFailure(Exception error)
    {
        for (var e = error; e is not null; e = e.InnerException)
        {
            if (e is HttpRequestException or IOException or SocketException or TimeoutException) return true;
        }
        return false;
    }
}
