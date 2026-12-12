using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Input;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Hermes.Services;
using Windows.ApplicationModel.DataTransfer;

namespace Hermes.Models;

/// <summary>Base class for the immutable room event rows after they are dressed for XAML.</summary>
public abstract class RoomRowItem(string key, RoomTranscriptRow row) : ObservableObject
{
    public string Key { get; } = key;
    public RoomTranscriptRow Row { get; } = row;
}

public sealed class RoomUserRowItem(string key, RoomTranscriptRow row) : RoomRowItem(key, row)
{
    public string Text => Row.Content ?? "";
    public bool HasText => Text.Length > 0;

    private static string? Str(JsonObject obj, string key)
    {
        var node = obj[key];
        if (node is null) return null;
        try { return node.GetValue<string>(); } catch { return node.ToString().Trim('"'); }
    }

    public static (IReadOnlyList<MediaRef> Media, IReadOnlyList<string> Fallback) ParseAttachments(List<JsonObject>? attachments)
    {
        if (attachments is null || attachments.Count == 0) return ([], []);
        var media = new List<MediaRef>();
        var fallback = new List<string>();
        foreach (var att in attachments)
        {
            var url = Str(att, "mediaUrl");
            if (url is not null && MediaRef.Parse(url) is { } parsed)
                media.Add(parsed);
            else
                fallback.Add(Str(att, "filename") ?? Str(att, "name") ?? "attachment");
        }
        return (media, fallback);
    }

    public IReadOnlyList<MediaRef> MediaAttachments { get; } = ParseAttachments(row.Attachments).Media;
    public bool HasMediaAttachments => MediaAttachments.Count > 0;
    public IReadOnlyList<string> Files { get; } = ParseAttachments(row.Attachments).Fallback;
    public bool HasFiles => Files.Count > 0;
}

public sealed partial class RoomMemberRowItem(string key, RoomTranscriptRow row) : RoomRowItem(key, row)
{
    public string SpeakerName => Row.Speaker?.DisplayName ?? Row.Speaker?.Handle ?? Row.Speaker?.MemberId ?? "Room member";
    public int ColorIndex => Row.Speaker?.ColorIndex ?? 0;
    public string RoundText => Row.RoundIndex is { } round ? $"round {round + 1}" : "";
    public bool HasRound => RoundText.Length > 0;
    public string Text => Row.Content ?? "";
    public bool HasText => Text.Length > 0;
    public IReadOnlyList<MediaRef> MediaAttachments { get; } = RoomUserRowItem.ParseAttachments(row.Attachments).Media;
    public bool HasMediaAttachments => MediaAttachments.Count > 0;

    public string ToolSummary
    {
        get
        {
            var tools = (Row.ToolRecords ?? []).Select(tool => tool.Name).Where(name => !string.IsNullOrWhiteSpace(name)).Cast<string>().Distinct().ToArray();
            if (tools.Length == 0) return "";
            var omitted = Row.ToolsOmitted is > 0 ? $" · {Row.ToolsOmitted} omitted" : "";
            return $"Used {string.Join(" · ", tools)}{omitted}";
        }
    }

    public bool HasToolSummary => ToolSummary.Length > 0;

    [ObservableProperty]
    public partial string CopyLabel { get; set; } = "Copy reply";

    [RelayCommand]
    private async Task Copy()
    {
        var package = new DataPackage();
        package.SetText(Text);
        Clipboard.SetContent(package);
        Services.Sounds.Play("copy");
        CopyLabel = "Copied";
        await Task.Delay(1200);
        CopyLabel = "Copy reply";
    }
}

/// <summary>A dim room machinery row. Detail stays behind one chevron, exactly like the chat system row.</summary>
public sealed partial class RoomSystemRowItem : RoomRowItem
{
    private readonly Func<RoomRetry, Task> _retry;
    private readonly Func<RoomContinueDiscussion, Task> _continueDiscussion;

    public RoomSystemRowItem(
        string key,
        RoomTranscriptRow row,
        bool expanded,
        bool retrying,
        bool continuing,
        bool continued,
        Func<RoomRetry, Task> retry,
        Func<RoomContinueDiscussion, Task> continueDiscussion) : base(key, row)
    {
        _retry = retry;
        _continueDiscussion = continueDiscussion;
        IsExpanded = expanded;
        Retrying = retrying;
        Continuing = continuing;
        Continued = continued;
    }

    public string Summary => Row.Summary ?? Row.Kind?.Replace('.', ' ') ?? "Room notice";
    public string Detail => Row.Detail ?? "";
    public string Tone => Row.Tone ?? "room";
    public bool HasDetail => Detail.Length > 0;
    public bool IsError => Tone == "error";
    public RoomRetry? Retry => Row.Retry;
    public RoomContinueDiscussion? Continuation => Row.ContinueDiscussion;
    public bool HasRetry => Retry?.TaskId is { Length: > 0 };
    public bool HasContinuation => Continuation?.DiscussionEventId is { Length: > 0 } && !Continued;
    public bool HasActions => HasRetry || HasContinuation;
    public string RetryLabel => Retrying ? "Retrying…" : "Retry";
    public string ContinueLabel => Continuing ? "Continuing…" : "Continue discussion";
    public bool CanRetry => HasRetry && !Retrying;
    public bool CanContinue => HasContinuation && !Continuing;

    [ObservableProperty]
    public partial bool IsExpanded { get; set; }

    [ObservableProperty]
    public partial bool Retrying { get; set; }

    [ObservableProperty]
    public partial bool Continuing { get; set; }

    [ObservableProperty]
    public partial bool Continued { get; set; }

    public void UpdateState(bool retrying, bool continuing, bool continued)
    {
        Retrying = retrying;
        Continuing = continuing;
        Continued = continued;
    }

    partial void OnRetryingChanged(bool value)
    {
        OnPropertyChanged(nameof(RetryLabel));
        OnPropertyChanged(nameof(CanRetry));
    }

    partial void OnContinuingChanged(bool value)
    {
        OnPropertyChanged(nameof(ContinueLabel));
        OnPropertyChanged(nameof(CanContinue));
    }

    partial void OnContinuedChanged(bool value)
    {
        OnPropertyChanged(nameof(HasContinuation));
        OnPropertyChanged(nameof(HasActions));
        OnPropertyChanged(nameof(CanContinue));
    }

    [RelayCommand]
    private void Toggle() => IsExpanded = !IsExpanded;

    [RelayCommand]
    private Task RetryNow() => Retry is null ? Task.CompletedTask : _retry(Retry);

    [RelayCommand]
    private Task ContinueNow() => Continuation is null ? Task.CompletedTask : _continueDiscussion(Continuation);
}

public sealed class RoomRoundRowItem(string key, RoomTranscriptRow row) : RoomRowItem(key, row)
{
    public string Summary => Row.Summary ?? "Round";
}

public sealed class RoomApprovalChoice(string label, string value, Func<string, string, Task> answer)
{
    public string Label { get; } = label;
    public string Value { get; } = value;
    public ICommand Command { get; } = new AsyncRelayCommand(() => answer(value, label));
}

/// <summary>The room approval projection as the same inline choice card chat approvals use.</summary>
public sealed partial class RoomApprovalRowItem : RoomRowItem
{
    public RoomApprovalRowItem(
        string key,
        RoomTranscriptRow row,
        RoomApproval approval,
        Func<RoomApproval, string, string, Task> answer,
        string? existingAnswer,
        string? existingError,
        bool responding) : base(key, row)
    {
        Approval = approval;
        Answer = existingAnswer;
        Error = existingError;
        Responding = responding;
        foreach (var choice in approval.Prompt.Choices)
            Choices.Add(new RoomApprovalChoice(choice.Label, choice.Value, (value, label) => answer(approval, value, label)));
    }

    public RoomApproval Approval { get; }
    public string Header => "APPROVAL" + (Approval.Speaker?.DisplayName is { Length: > 0 } speaker ? " · " + speaker : "");
    public string Question => Approval.Prompt.Question;
    public string Detail => Approval.Prompt.Detail;
    public bool HasDetail => Detail.Length > 0;
    public List<RoomApprovalChoice> Choices { get; } = [];

    [ObservableProperty]
    public partial string? Answer { get; set; }

    [ObservableProperty]
    public partial string? Error { get; set; }

    [ObservableProperty]
    public partial bool Responding { get; set; }

    public bool IsOpen => Answer is null;
    public bool IsAnswered => Answer is not null;
    public bool HasError => !string.IsNullOrEmpty(Error);

    partial void OnAnswerChanged(string? value)
    {
        OnPropertyChanged(nameof(IsOpen));
        OnPropertyChanged(nameof(IsAnswered));
    }

    partial void OnErrorChanged(string? value) => OnPropertyChanged(nameof(HasError));
}

/// <summary>An approval tool-call whose payload did not decode. It is explicit rather than raw JSON in the transcript.</summary>
public sealed class RoomUnreadableApprovalRowItem(string key, RoomTranscriptRow row) : RoomRowItem(key, row)
{
    public string Text => "This approval request could not be read.";
}

/// <summary>Keep a dressed row only when its rendered source is still current.</summary>
public static class RoomRowReuse
{
    public static bool CanReuse(RoomRowItem existing, RoomRowItem fresh, RoomTranscriptRow row)
    {
        if (existing.GetType() != fresh.GetType()) return false;
        if (existing is RoomApprovalRowItem oldApproval && fresh is RoomApprovalRowItem newApproval)
            return SameApproval(oldApproval.Approval, newApproval.Approval);
        return ReferenceEquals(existing.Row, row) || SameContent(existing.Row, row);
    }

    /// <summary>Compare rendered fields; JSON node identity is not stable across polls.</summary>
    public static bool SameContent(RoomTranscriptRow a, RoomTranscriptRow b) =>
        JsonSerializer.Serialize(a) == JsonSerializer.Serialize(b);

    private static bool SameApproval(RoomApproval a, RoomApproval b) =>
        a.MemberId == b.MemberId && a.TaskId == b.TaskId && a.RequestId == b.RequestId && a.Generation == b.Generation &&
        a.Prompt.PromptId == b.Prompt.PromptId && a.Prompt.Generation == b.Prompt.Generation &&
        a.Prompt.Question == b.Prompt.Question && a.Prompt.Detail == b.Prompt.Detail &&
        a.Prompt.Choices.Select(c => (c.Label, c.Value)).SequenceEqual(b.Prompt.Choices.Select(c => (c.Label, c.Value))) &&
        (a.Speaker?.MemberId, a.Speaker?.DisplayName, a.Speaker?.Handle, a.Speaker?.ColorIndex) ==
        (b.Speaker?.MemberId, b.Speaker?.DisplayName, b.Speaker?.Handle, b.Speaker?.ColorIndex);
}
