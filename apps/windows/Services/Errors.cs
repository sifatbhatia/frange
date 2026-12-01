namespace Hermes.Services;

/// <summary>Turns transport failures into one plain sentence the user can act on.</summary>
public static class Errors
{
    public static string Friendly(Exception e, BridgeClient bridge) => e switch
    {
        BridgeException { Status: 401 } => "The token is no longer valid. Pair again from Settings.",
        BridgeException b => b.Message,
        HttpRequestException or TaskCanceledException or IOException => $"Can’t reach the bridge at {bridge.Pairing.BaseUrl}. Make sure it’s running, then try again.",
        _ => e.Message,
    };
}
