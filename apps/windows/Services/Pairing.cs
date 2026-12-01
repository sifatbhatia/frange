using System.Text.Json.Nodes;
using Windows.Security.Credentials;

namespace Hermes.Services;

public sealed record PairingInfo(string BaseUrl, string Token);

/// <summary>Where the bridge lives and the token that unlocks it, kept in the Windows credential vault.</summary>
public static class Pairing
{
    private const string Resource = "HermesCompanion";

    public static PairingInfo? Load()
    {
        try
        {
            var credential = new PasswordVault().FindAllByResource(Resource).FirstOrDefault();
            if (credential is null) return null;
            credential.RetrievePassword();
            return new PairingInfo(credential.UserName, credential.Password);
        }
        catch
        {
            return null;
        }
    }

    public static void Save(PairingInfo info)
    {
        Clear();
        new PasswordVault().Add(new PasswordCredential(Resource, info.BaseUrl, info.Token));
    }

    public static void Clear()
    {
        try
        {
            var vault = new PasswordVault();
            foreach (var credential in vault.FindAllByResource(Resource)) vault.Remove(credential);
        }
        catch
        {
            // Nothing stored.
        }
    }

    /// <summary>Accepts "host", "host:port" or a full URL and returns an origin, or null.</summary>
    public static string? NormalizeBaseUrl(string input)
    {
        var text = input.Trim();
        if (text.Length == 0) return null;
        if (!text.Contains("://")) text = "http://" + text;
        if (!Uri.TryCreate(text, UriKind.Absolute, out var uri)) return null;
        var port = uri.IsDefaultPort ? 8787 : uri.Port;
        return $"{uri.Scheme}://{uri.Host}:{port}";
    }

    /// <summary>On the machine running the bridge, its token is on disk: offer it so there is nothing to type.</summary>
    public static PairingInfo? LocalBridge()
    {
        try
        {
            var file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".hermes-companion", "bridge.json");
            if (!File.Exists(file)) return null;
            var json = JsonNode.Parse(File.ReadAllText(file));
            var token = json?["token"]?.GetValue<string>();
            var port = json?["port"]?.GetValue<int>() ?? 8787;
            return string.IsNullOrEmpty(token) ? null : new PairingInfo($"http://localhost:{port}", token);
        }
        catch
        {
            return null;
        }
    }
}
