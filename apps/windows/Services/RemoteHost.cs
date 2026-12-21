using System.Diagnostics;
using System.Text.Json;

namespace Hermes.Services;

// The process owns one grant set. Its stdin is a private control channel;
// EOF (including app exit) closes the tunnel. No HTTP admin listener.
internal static class RemoteHost
{
    public sealed record Device(int Id, long Expires);
    private sealed record Update(string Message, bool? Waiting, string[]? Qr, Device[]? Devices);
    private static Process? _host;
    public static bool Running => _host is not null;
    public static bool Waiting { get; private set; }
    public static string[] Qr { get; private set; } = [];
    public static Device[] Devices { get; private set; } = [];
    public static string Status { get; private set; } = "Remote access is off.";
    public static event Action? Changed;

    public static async Task StartAsync()
    {
        if (Running) return;
        var script = Path.Combine(AppContext.BaseDirectory, "remote", "remote.mjs");
        var node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
        if (!File.Exists(script) || !File.Exists(node))
        {
            Status = "Requires the remote-enabled package and Node.js 22.19 or later in Program Files.";
            Changed?.Invoke();
            return;
        }
        var start = new ProcessStartInfo(node)
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            WorkingDirectory = Path.GetDirectoryName(script)!,
            ArgumentList = { script, "--desktop" },
        };
        start.Environment.Remove("NODE_OPTIONS");
        start.Environment.Remove("NODE_PATH");
        start.Environment.Remove("NODE_TLS_REJECT_UNAUTHORIZED");
        using var process = new Process { StartInfo = start };
        _host = process;
        var ended = "Remote access stopped. Check Node.js, the local gateway and OpenTunnel.";
        try
        {
            process.Start();
            process.BeginErrorReadLine();
            Status = "Starting remote access...";
            Changed?.Invoke();
            var first = true;
            while (await process.StandardOutput.ReadLineAsync() is { } line && _host == process)
            {
                var update = JsonSerializer.Deserialize<Update>(line, JsonSerializerOptions.Web);
                if (update is null) break;
                if (first)
                {
                    first = false;
                    Send("enable");
                    continue;
                }
                Status = update.Message;
                if (update.Waiting is bool waiting)
                {
                    Waiting = waiting;
                    Qr = update.Qr ?? [];
                    Devices = update.Devices ?? [];
                }
                Changed?.Invoke();
            }
        }
        catch (Exception) { ended = "Remote helper unavailable. Check the package and Node.js."; }
        finally
        {
            if (_host == process) Stop(ended);
        }
    }

    public static void Send(string command)
    {
        try { _host?.StandardInput.WriteLine(command); }
        catch (Exception) { Stop("Remote helper disconnected."); }
    }

    public static void Stop(string message = "Remote access is off.")
    {
        var process = _host;
        _host = null;
        try { process?.StandardInput.Close(); } catch (InvalidOperationException) { }
        try { if (process is { HasExited: false }) process.Kill(); }
        catch (InvalidOperationException) { }
        Status = message;
        Waiting = false;
        Devices = [];
        Qr = [];
        Changed?.Invoke();
    }
}
