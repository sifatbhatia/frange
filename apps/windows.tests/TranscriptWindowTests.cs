using System.Collections.Specialized;
using Hermes.Models;
using Xunit;

namespace Frange.Tests;

public class TranscriptWindowTests
{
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
