using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public class DraftKeyTests
{
    [Fact]
    public void KeysSeparateBridgeAndDestination()
    {
        var bridge = "http://192.168.1.10:8787";
        // Every distinct destination gets its own key, and the same one is stable.
        var thread = ConversationDrafts.Key(bridge, "thread:abc");
        Assert.Equal(thread, ConversationDrafts.Key(bridge, "thread:abc"));
        Assert.NotEqual(thread, ConversationDrafts.Key(bridge, "thread:def"));
        Assert.NotEqual(thread, ConversationDrafts.Key(bridge, "bot:abc"));
        Assert.NotEqual(thread, ConversationDrafts.Key(bridge, "new"));
        // A different bridge never shares a draft, even for the same thread id.
        Assert.NotEqual(thread, ConversationDrafts.Key("http://other-host:8787", "thread:abc"));
    }

    [Fact]
    public void KeysIgnoreCosmeticUrlSpelling()
    {
        var a = ConversationDrafts.Key("http://Host.Example:8787/", "new");
        var b = ConversationDrafts.Key("http://host.example:8787", "new");
        Assert.Equal(a, b);
    }

    [Fact]
    public void StaleRestoreGuardRequiresUntouchedUnswitchedDraft()
    {
        // Stored text restores only when the user neither typed nor switched away.
        Assert.True(ConversationDrafts.ShouldRestore("hello", userTyped: false, switched: false));
        Assert.False(ConversationDrafts.ShouldRestore("hello", userTyped: true, switched: false));
        Assert.False(ConversationDrafts.ShouldRestore("hello", userTyped: false, switched: true));
        // Nothing stored means nothing to restore; empty drafts never resurrect.
        Assert.False(ConversationDrafts.ShouldRestore(null, userTyped: false, switched: false));
        Assert.False(ConversationDrafts.ShouldRestore("", userTyped: false, switched: false));
    }

    [Fact]
    public void CachedSnapshotNeverCountsAsStopped()
    {
        // A cached copy with running absent/false must not release anything: only a live explicit false does.
        var cached = new System.Text.Json.Nodes.JsonObject { ["threadId"] = "t", ["offlineFallback"] = true, ["running"] = false };
        Assert.False(LiveConversation.HasStopped(cached, "t"));
        var liveStopped = new System.Text.Json.Nodes.JsonObject { ["threadId"] = "t", ["running"] = false };
        Assert.True(LiveConversation.HasStopped(liveStopped, "t"));
    }

    [Fact]
    public void SwitchingFlushToOldDestinationNeverLeaksOrClearsWrongKey()
    {
        var saved = new List<(string Destination, string Text)>();
        var buffer = new DraftBuffer((destination, text) => saved.Add((destination, text)), "thread:A");
        // Type in A, switch to B, type in B, switch straight back to A.
        buffer.Edit("draft for A");
        buffer.Select("thread:B");
        buffer.Edit("draft for B");
        buffer.Select("thread:A");
        // Each flush lands on the conversation the text was typed in — A keeps its draft, B keeps its own.
        Assert.Equal(new[] { ("thread:A", "draft for A"), ("thread:B", "draft for B") }, saved);
        Assert.False(buffer.HasPending);
    }

    [Fact]
    public void EditThenEmptyFlushesTheClearAndBumpsRevisionSoRestoreAbandons()
    {
        var saved = new List<(string Destination, string Text)>();
        var buffer = new DraftBuffer((destination, text) => saved.Add((destination, text)));
        buffer.Edit("typed");
        var captured = buffer.Revision;
        // The user clears everything before a restore completes: the revision must move.
        buffer.Edit("");
        Assert.NotEqual(captured, buffer.Revision);
        buffer.Flush();
        Assert.Equal(new[] { ("new", "") }, saved);
        // And a redundant flush submits nothing twice.
        buffer.Flush();
        Assert.Single(saved);
    }

    [Fact]
    public void FlushBeforeDelaySubmitsSynchronouslyNothingIsLost()
    {
        var saved = new List<(string Destination, string Text)>();
        var buffer = new DraftBuffer((destination, text) => saved.Add((destination, text)));
        buffer.Edit("unsent words");
        // Simulated disposal before the debounce delay elapsed: the synchronous flush is the only copy.
        buffer.Flush();
        Assert.Equal(new[] { ("new", "unsent words") }, saved);
        Assert.False(buffer.HasPending);
    }
}
