using System.Diagnostics;

namespace Hermes.Services;

/// <summary>
/// Starts the bundled bridge (<c>bridge\frange-bridge.exe</c> next to the app) when the saved address is this machine
/// and nothing answers there. The bridge keeps running after the app closes, so a phone stays connected.
/// </summary>
public static class BridgeHost
{
    public static string? ExePath
    {
        get
        {
            var candidates = new[]
            {
                Environment.GetEnvironmentVariable("FRANGE_BRIDGE_EXE"),
                Path.Combine(AppContext.BaseDirectory, "bridge", "frange-bridge.exe"),
            };
            return candidates.FirstOrDefault(c => !string.IsNullOrEmpty(c) && File.Exists(c));
        }
    }

    /// <summary>
    /// "localhost" tries IPv6 first and, on some PCs, waits seconds before falling back to IPv4; the bridge listens on IPv4.
    /// Talk to the loopback address directly.
    /// </summary>
    public static string Loopback(string baseUrl) =>
        Uri.TryCreate(baseUrl, UriKind.Absolute, out var uri) && uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
            ? new UriBuilder(uri) { Host = "127.0.0.1" }.Uri.ToString().TrimEnd('/')
            : baseUrl;

    public static bool IsLocal(string baseUrl) =>
        Uri.TryCreate(baseUrl, UriKind.Absolute, out var uri) && (uri.IsLoopback || uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase));

    private static async Task<bool> HealthyAsync(string baseUrl)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(4) };
            var json = await http.GetStringAsync(Loopback(baseUrl).TrimEnd('/') + "/health");
            return json.Contains("\"ok\":true", StringComparison.Ordinal);
        }
        catch
        {
            return false;
        }
    }

    /// <summary>True when native Hermes (or an explicit legacy bridge) answers at <paramref name="baseUrl"/>.</summary>
    public static async Task<bool> EnsureAsync(string baseUrl, int waitSeconds = 45)
    {
        if (await HealthyAsync(baseUrl)) return true;
        if (!IsLocal(baseUrl)) return false;

        // Prefer starting native Hermes_Gateway directly; fall back to legacy frange-bridge.exe only if bundled/configured.
        try
        {
            var taskStart = new ProcessStartInfo("schtasks.exe", "/Run /TN Hermes_Gateway")
            {
                CreateNoWindow = true,
                UseShellExecute = false,
            };
            Process.Start(taskStart);
            for (var i = 0; i < Math.Min(waitSeconds, 20); i++)
            {
                await Task.Delay(1000);
                if (await HealthyAsync(baseUrl)) return true;
            }
        }
        catch { }

        if (ExePath is not { } exe) return false;

        var port = new Uri(baseUrl).Port;
        var start = new ProcessStartInfo(exe)
        {
            CreateNoWindow = true,
            UseShellExecute = false,
            WorkingDirectory = Path.GetDirectoryName(exe)!,
        };
        start.Environment["BRIDGE_PORT"] = port.ToString();
        try
        {
            Process.Start(start);
        }
        catch
        {
            return false;
        }

        for (var i = 0; i < waitSeconds; i++)
        {
            await Task.Delay(1000);
            if (await HealthyAsync(baseUrl)) return true;
        }
        return false;
    }
}
