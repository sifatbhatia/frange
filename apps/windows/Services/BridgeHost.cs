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

    public static string? EdgeExePath
    {
        get
        {
            var localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var candidates = new[]
            {
                Environment.GetEnvironmentVariable("HERMES_EDGE_EXE"),
                string.IsNullOrEmpty(localApp) ? null : Path.Combine(localApp, "hermes", "bin", "hermes-edge.exe"),
            };
            return candidates.FirstOrDefault(c => !string.IsNullOrEmpty(c) && File.Exists(c));
        }
    }

    private static void TryStartTask(string taskName)
    {
        try
        {
            Process.Start(new ProcessStartInfo("schtasks.exe", $"/Run /TN {taskName}")
            {
                CreateNoWindow = true,
                UseShellExecute = false,
            });
        }
        catch { }
    }

    private static void TryStartEdgeProcess(int port)
    {
        if (EdgeExePath is not { } edgeExe) return;
        try
        {
            var psi = new ProcessStartInfo(edgeExe)
            {
                CreateNoWindow = true,
                UseShellExecute = false,
                WorkingDirectory = Path.GetDirectoryName(edgeExe)!,
            };
            if (port > 0) psi.Environment["HERMES_EDGE_PORT"] = port.ToString();
            Process.Start(psi);
        }
        catch { }
    }

    /// <summary>True when native Hermes and its local edge (or an explicit legacy bridge) answer at <paramref name="baseUrl"/>.</summary>
    public static async Task<bool> EnsureAsync(string baseUrl, int waitSeconds = 45)
    {
        var loopbackUrl = Loopback(baseUrl);
        if (await HealthyAsync(loopbackUrl)) return true;
        if (!IsLocal(baseUrl)) return false;

        var port = Uri.TryCreate(loopbackUrl, UriKind.Absolute, out var uri) ? uri.Port : 8787;

        // Cold start ensures both the Python gateway (8788) and the Rust edge (8787) are available.
        TryStartTask("Hermes_Gateway");
        if (port != 8788)
        {
            TryStartTask("Hermes_Edge");
        }

        var edgeSpawned = false;
        for (var i = 0; i < Math.Min(waitSeconds, 20); i++)
        {
            await Task.Delay(1000);
            if (await HealthyAsync(loopbackUrl)) return true;
            // If the scheduled edge task is absent or slow on cold start, start hermes-edge.exe directly once.
            if (!edgeSpawned && port != 8788 && i == 3)
            {
                edgeSpawned = true;
                TryStartEdgeProcess(port);
            }
        }

        if (ExePath is not { } exe) return false;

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
            if (await HealthyAsync(loopbackUrl)) return true;
        }
        return false;
    }
}
