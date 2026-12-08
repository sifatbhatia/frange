using Hermes.Models;
using Xunit;

namespace Frange.Tests;

public sealed class RoomCadenceTests
{
    private static RoomTranscriptRow MemberRow(long seq, string id, string speaker, string text = "hello") =>
        new()
        {
            Id = id,
            Role = "assistant",
            Content = text,
            Seq = seq,
            Speaker = new RoomSpeaker { MemberId = speaker, Handle = speaker, DisplayName = speaker, ColorIndex = 1 },
        };

    private static RoomTranscriptRow UserRow(long seq, string id, string text = "hi") =>
        new() { Id = id, Role = "user", Content = text, Seq = seq };

    [Fact]
    public void HistoryAndScrollbackRenderInstantly()
    {
        var cadence = new RoomCadenceQueue(reducedMotion: false);
        cadence.MarkInitialOpen([MemberRow(10, "m1", "producer"), MemberRow(12, "m2", "copywriter")]);
        Assert.Equal(12, cadence.OpenWatermarkSeq);
        Assert.False(cadence.HasPending);
        Assert.False(cadence.IsHidden("m1"));

        cadence.IngestHistory([MemberRow(5, "m0", "strategist")]);
        Assert.False(cadence.HasPending);
        Assert.False(cadence.IsHidden("m0"));
    }

    [Fact]
    public void BatchOfThreeLiveRepliesRevealsSeriallyInSeqOrder()
    {
        var cadence = new RoomCadenceQueue(reducedMotion: false);
        cadence.MarkInitialOpen([UserRow(10, "u1")]);

        var enqueued = cadence.IngestLive([
            UserRow(11, "u2", "everyone weigh in"),
            MemberRow(14, "m3", "strategist", "Third"),
            MemberRow(12, "m1", "producer", "First"),
            MemberRow(13, "m2", "copywriter", "Second"),
        ]);

        Assert.True(enqueued);
        Assert.False(cadence.IsHidden("u2"));
        Assert.True(cadence.IsHidden("m1"));
        Assert.True(cadence.IsHidden("m2"));
        Assert.True(cadence.IsHidden("m3"));
        Assert.Equal(3, cadence.PendingCount);

        var typing = cadence.TypingIndicators([]);
        Assert.Single(typing);
        Assert.Equal("producer is typing…", typing[0].Label);

        Assert.Equal("m1", cadence.RevealNext()?.Id);
        Assert.Equal("m2", cadence.RevealNext()?.Id);
        Assert.Equal("m3", cadence.RevealNext()?.Id);
        Assert.False(cadence.HasPending);
    }

    [Fact]
    public void TypingIndicatorsTrackLivePresenceAndClearWhenPassed()
    {
        var cadence = new RoomCadenceQueue(reducedMotion: false);
        var presence = new[]
        {
            new RoomPresenceEntry
            {
                MemberId = "producer",
                Status = "running",
                Tool = "web_search",
                Speaker = new RoomSpeaker { MemberId = "producer", DisplayName = "Producer", ColorIndex = 2 },
            },
            new RoomPresenceEntry
            {
                MemberId = "builder",
                Status = "stopping",
                Speaker = new RoomSpeaker { MemberId = "builder", DisplayName = "Builder", ColorIndex = 3 },
            },
        };
        var indicators = cadence.TypingIndicators(presence);
        Assert.Single(indicators);
        Assert.Equal("Producer is typing · web_search…", indicators[0].Label);
        Assert.Empty(cadence.TypingIndicators([]));
    }

    [Fact]
    public void ReducedMotionRevealsInstantly()
    {
        var cadence = new RoomCadenceQueue(reducedMotion: true);
        cadence.MarkInitialOpen([UserRow(1, "u1")]);
        Assert.False(cadence.IngestLive([MemberRow(2, "m1", "producer")]));
        Assert.False(cadence.HasPending);
        Assert.False(cadence.IsHidden("m1"));
    }
}
