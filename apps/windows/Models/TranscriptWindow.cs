using System.Collections.ObjectModel;
using System.Collections.Specialized;
using System.ComponentModel;

namespace Hermes.Models;

/// <summary>Realize history in pages. Live edits must not remount other rows or their WebViews.</summary>
public sealed class TranscriptWindow : ObservableCollection<ChatItem>
{
    private const int Page = 60;
    private int _first;
    public ObservableCollection<ChatItem> Visible { get; } = [];
    public bool HasEarlier => _first > 0;

    // An agent may reuse its message id across a tool call. Text can only
    // extend the current tail, never a paragraph above a later tool or card.
    public AssistantItem? StreamingTail => Count > 0 && this[^1] is AssistantItem { Streaming: true } item ? item : null;

    public void AppendReply(string id, string delta)
    {
        if (delta.Length == 0) return;
        if (StreamingTail is { } tail && tail.MessageId == id) tail.Text += delta;
        else Add(new AssistantItem { MessageId = id, Text = delta, Streaming = true });
    }

    protected override void InsertItem(int index, ChatItem item)
    {
        if (index == Count && StreamingTail is { } tail) tail.Streaming = false;
        base.InsertItem(index, item);
    }

    public void ReplaceHistory(IReadOnlyList<ChatItem> history)
    {
        CheckReentrancy();
        Items.Clear();
        foreach (var row in history) Items.Add(row);
        OnPropertyChanged(new PropertyChangedEventArgs(nameof(Count)));
        OnPropertyChanged(new PropertyChangedEventArgs("Item[]"));
        OnCollectionChanged(new NotifyCollectionChangedEventArgs(NotifyCollectionChangedAction.Reset));
    }

    public void LoadEarlier()
    {
        var start = Math.Max(0, _first - Page);
        while (_first > start) Visible.Insert(0, this[--_first]);
    }

    protected override void OnCollectionChanged(NotifyCollectionChangedEventArgs change)
    {
        var index = change.NewStartingIndex;
        switch (change.Action)
        {
            case NotifyCollectionChangedAction.Add:
                if (index < _first) _first++;
                else Visible.Insert(index - _first, this[index]);
                break;
            case NotifyCollectionChangedAction.Remove:
                if (change.OldStartingIndex < _first) _first--;
                else Visible.RemoveAt(change.OldStartingIndex - _first);
                break;
            case NotifyCollectionChangedAction.Replace:
                if (index >= _first) Visible[index - _first] = this[index];
                break;
            default:
                _first = Math.Max(0, Count - Page);
                if (Visible.Count > 0) Visible.Clear();
                for (var i = _first; i < Count; i++) Visible.Add(this[i]);
                break;
        }
        base.OnCollectionChanged(change);
    }
}
