namespace Hermes.Services;

public enum BridgeConnection { Connected, Offline, GatewayDown, Reconnecting }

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
    // Gateway readiness is separate from edge reachability: only a health answer may change it,
    // so a successful control call can never clear a restarting gateway's gateway:false early.
    private bool _gatewayReady = true;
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
        // Edge reachability and gateway readiness are named separately: the PC answering while its
        // gateway restarts is a different situation from the PC not answering at all.
        State = _reconnecting ? BridgeConnection.Reconnecting
            : _reachable == false ? BridgeConnection.Offline
            : !_gatewayReady ? BridgeConnection.GatewayDown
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

    private int _polling;

    private async Task PollOnceAsync(CancellationToken ct)
    {
        // Never overlap polls: a slow answer plus the timer would otherwise stack requests.
        if (Interlocked.Exchange(ref _polling, 1) != 0) return;
        try
        {
            // Bounded: a hung health read is indistinguishable from the edge being down after 6s.
            using var bounded = CancellationTokenSource.CreateLinkedTokenSource(ct);
            bounded.CancelAfter(TimeSpan.FromSeconds(6));
            try
            {
                var health = await _bridge.HealthAsync(bounded.Token);
                // The bridge answers while its gateway is still restarting (gateway:false): the edge is
                // reachable but the gateway is not usable until a later health check says it is ready.
                _gatewayReady = health["gateway"]?.GetValue<bool>() != false;
                NoteReachable(true);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                // The 6s budget ran out: treat the edge as unreachable.
                NoteReachable(false);
            }
            catch (OperationCanceledException) { }
            catch
            {
                if (!ct.IsCancellationRequested) NoteReachable(false);
            }
        }
        finally
        {
            _polling = 0;
        }
    }

    public void Dispose()
    {
        BridgeClient.ReachabilityNoted -= OnReachabilityNoted;
        _cts.Cancel();
        _cts.Dispose();
    }
}
