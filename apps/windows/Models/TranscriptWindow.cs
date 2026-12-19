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
