namespace Hermes.Services;

public enum BridgeConnection { Connected, Offline, Reconnecting }

/// <summary>
/// The one answer to "can the app reach the PC right now": a quiet /health poll every ten
/// seconds while the window is in front (paused when it is not), plus whatever the
/// stream-recovery logic knows. Nothing surfaces while Connected — calm by default.
/// </summary>
public sealed class ConnectionMonitor : IDisposable
{
    private readonly BridgeClient _bridge;
    private readonly CancellationTokenSource _cts = new();
    private bool? _reachable;
    private bool _reconnecting;
    private BridgeConnection _state = BridgeConnection.Connected;

    /// <summary>Raised when State flips; not necessarily on the UI thread.</summary>
    public event Action? Changed;

    public BridgeConnection State
    {
        get => _state;
        private set
        {
            if (_state == value) return;
            _state = value;
            Changed?.Invoke();
        }
    }

    public ConnectionMonitor(BridgeClient bridge)
    {
        _bridge = bridge;
        BridgeClient.ReachabilityNoted += OnReachabilityNoted;
        _ = PollLoopAsync(_cts.Token);
    }

    private void OnReachabilityNoted(bool ok) => NoteReachable(ok);

    public void NoteReachable(bool ok)
    {
        _reachable = ok;
        Recompute();
    }

    /// <summary>Set by the stream-recovery logic while it retries; its outcome decides what follows.</summary>
    public void SetReconnecting(bool on)
    {
        _reconnecting = on;
        Recompute();
    }

    private void Recompute()
    {
        State = _reconnecting ? BridgeConnection.Reconnecting
            : _reachable == false ? BridgeConnection.Offline
            : BridgeConnection.Connected;
    }

    public void PollNow() => _ = PollOnceAsync(_cts.Token);

    private async Task PollLoopAsync(CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested)
            {
                await Task.Delay(10_000, ct);
                if (!App.IsActive) continue;
                await PollOnceAsync(ct);
            }
        }
        catch (OperationCanceledException) { }
    }

    private async Task PollOnceAsync(CancellationToken ct)
    {
        try
        {
            await _bridge.HealthAsync(ct);
            NoteReachable(true);
        }
        catch (OperationCanceledException) { }
        catch
        {
            if (!ct.IsCancellationRequested) NoteReachable(false);
        }
    }

    public void Dispose()
    {
        BridgeClient.ReachabilityNoted -= OnReachabilityNoted;
        _cts.Cancel();
        _cts.Dispose();
    }
}
