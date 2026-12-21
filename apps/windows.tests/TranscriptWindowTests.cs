using System.Collections.Specialized;
using Hermes.Models;
using Xunit;

namespace Frange.Tests;

public class TranscriptWindowTests
{
    [Fact]
    public void StatusChangesDoNotAddRowsAndTextAfterAToolCannotEditAnEarlierParagraph()
    {
        var transcript = new TranscriptWindow();
        var presence = new RunPresence();
        presence.Begin();
        transcript.AppendReply("reply", "First");
        var first = transcript.StreamingTail!;
        var changes = new List<string>();
        first.PropertyChanged += (_, e) => changes.Add(e.PropertyName!);
        for (var i = 0; i < 80; i++)
        {
            presence.SetStatus("Checking", i);
            presence.Write();
            transcript.AppendReply("reply", ".");
        }
        Assert.Same(first, Assert.Single(transcript.Visible));
        Assert.All(changes, name => Assert.Equal(nameof(AssistantItem.Text), name));
        var tool = new WorkItem();
        transcript.Add(tool);
        Assert.False(first.Streaming);
        transcript.AppendReply("reply", "Second");
        Assert.Equal("First" + new string('.', 80), first.Text);
        Assert.Same(tool, transcript.Visible[1]);
        Assert.Equal("Second", transcript.StreamingTail!.Text);
        Assert.Equal(3, transcript.Visible.Count);
    }

    [Fact]
    public void PendingInputTakesPrecedenceOverTicksAndCompletionAndCannotLeakToTheNextTurn()
    {
        var presence = new RunPresence();
        presence.Begin();
        presence.SetStatus("hermes_terminal", 0, tool: true);
        Assert.Contains("terminal", presence.Label);
        presence.SetRequest("approval");
        var approval = presence.Label;
        presence.Tick(63, animate: true);
        Assert.Equal("1:03", presence.Elapsed);
        Assert.Equal(approval, presence.Label);
        Assert.True(presence.NeedsAnswer);
        Assert.False(presence.Working);
        presence.End(completed: true);
        Assert.False(presence.Complete);
        presence.SetRequest(null);
        Assert.Empty(presence.Label);
        presence.Begin();
        presence.Write();
        var writing = presence.Label;
        presence.Tick(20, animate: false);
        Assert.Equal(writing, presence.Label);
        presence.Tick(24, animate: true);
        Assert.NotEqual(writing, presence.Label);
        presence.End();
        Assert.False(presence.Working);
        Assert.Empty(presence.Label);
        Assert.Empty(presence.Elapsed);
    }

    [Fact]
    public void LongOpenRealizesOnlyTheTailAndLiveEditsKeepExistingRowsMounted()
    {
        var window = new TranscriptWindow();
        var rows = Enumerable.Range(0, 200).Select(i => new UserItem { Text = $"row {i}" }).ToArray();
        var added = 0;
        var removed = 0;
        var resets = 0;
        window.Visible.CollectionChanged += (_, e) =>
        {
            added += e.NewItems?.Count ?? 0;
            removed += e.OldItems?.Count ?? 0;
            if (e.Action == NotifyCollectionChangedAction.Reset) resets++;
        };
        window.ReplaceHistory(rows);
        Assert.Equal(60, added);
        Assert.Same(rows[140], window.Visible[0]);
        var reply = new AssistantItem { MessageId = "a" };
        window.Add(reply);
        var work = new WorkItem();
        window.Insert(window.Count - 1, work);
        Assert.Same(work, window.Visible[^2]);
        window.Remove(work);
        window.LoadEarlier();
        Assert.Same(rows[80], window.Visible[0]);
        Assert.Same(reply, window.Visible[^1]);
        Assert.Equal(1, removed);
        Assert.Equal(0, resets);
        window[^1] = new NoteItem { Text = "replacement" };
        Assert.Same(window[^1], window.Visible[^1]);
        window.RemoveAt(0);
        while (window.HasEarlier) window.LoadEarlier();
        Assert.Equal(window.ToArray(), window.Visible.ToArray());
        window.Clear();
        Assert.Empty(window.Visible);
        Assert.False(window.HasEarlier);
    }
}
