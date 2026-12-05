using Xunit;
using System.Net.Sockets;
using Hermes.Services;

namespace Frange.Tests;

public class StreamRecoveryTests
{
    [Fact]
    public void BackoffIsHalfAMinuteOfTrying()
    {
        Assert.Equal([1000, 2000, 4000, 8000, 8000, 8000], StreamRecovery.BackoffMs);
    }

    [Fact]
    public void TranscriptReplacedOnlyWithNewerHistory()
    {
        Assert.False(StreamRecovery.ShouldReplaceTranscript(true, 0));
        Assert.True(StreamRecovery.ShouldReplaceTranscript(true, 3));
        Assert.True(StreamRecovery.ShouldReplaceTranscript(false, 0));
    }

    [Fact]
    public void IoFailuresAreTransport()
    {
        Assert.True(StreamRecovery.IsTransportFailure(new HttpRequestException("connection reset")));
        Assert.True(StreamRecovery.IsTransportFailure(new IOException("eof")));
        Assert.True(StreamRecovery.IsTransportFailure(new SocketException(104)));
        Assert.True(StreamRecovery.IsTransportFailure(new TimeoutException()));
    }

    [Fact]
    public void WrappedTransportCounts()
    {
        Assert.True(StreamRecovery.IsTransportFailure(new InvalidOperationException("outer", new IOException("inner"))));
    }

    [Fact]
    public void BridgeAnswersAreNotTransport()
    {
        // HTTP statuses and auth failures are BridgeException in this client — never a reconnect loop.
        Assert.False(StreamRecovery.IsTransportFailure(new InvalidOperationException("HTTP 500")));
        Assert.False(StreamRecovery.IsTransportFailure(new OperationCanceledException()));
        Assert.False(StreamRecovery.IsTransportFailure(new Exception("unauthorized")));
    }
}
