using System.Collections.ObjectModel;
using Windows.ApplicationModel.DataTransfer;
using System.Windows.Input;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Hermes.Models;

public abstract partial class ChatItem : ObservableObject;

public sealed record UserAttachmentCard(string Badge, string Name);

public sealed partial class UserItem : ChatItem
{
    public required string Text { get; init; }
    public IReadOnlyList<string> Files { get; init; } = [];

    /// <summary>Media the user attached (from bridge media markdown, or staged locally on send):
    /// rendered inline through the same MediaView as assistant media, never as a dead badge.</summary>
    public IReadOnlyList<Services.MediaRef> Media { get; init; } = [];

    /// <summary>The history id (`h-<rowId>`) when this message came from the stored transcript;
    /// null for one typed live — reactions match it exactly by Hermes row id.</summary>
    public string? MessageId { get; init; }

    /// <summary>Sent while a reply was running, to steer it rather than start a new turn.</summary>
    public bool IsSteer { get; init; }

    /// <summary>Emoji on the message (Hermes's react_to_message), one per author, space-separated.</summary>
    [ObservableProperty]
    public partial string Reactions { get; set; } = "";

    public bool HasReactions => Reactions.Length > 0;
    partial void OnReactionsChanged(string value) => OnPropertyChanged(nameof(HasReactions));

    public bool HasText => Text.Length > 0;
    public bool HasFiles => Files.Count > 0;
    public bool HasMedia => Media.Count > 0;

    public IReadOnlyList<UserAttachmentCard> AttachmentCards =>
        Files.Select(f => new UserAttachmentCard(BadgeForFile(f), f)).ToArray();

    public static string BadgeForFile(string filename)
    {
        var ext = System.IO.Path.GetExtension(filename).TrimStart('.').ToLowerInvariant();
        return ext switch
        {
            "png" or "jpg" or "jpeg" or "gif" or "webp" or "heic" or "avif" or "bmp" or "svg" => "IMG",
            "mp4" or "mov" or "webm" or "mkv" or "m4v" => "VID",
            "mp3" or "wav" or "m4a" or "ogg" or "flac" => "AUD",
            "pdf" => "PDF",
            "zip" or "tar" or "gz" or "7z" or "rar" => "ZIP",
            "json" or "yaml" or "yml" or "xml" or "csv" or "ts" or "tsx" or "js" or "py" or "cs" or "kt" or "swift" or "rs" or "go" or "md" => "CODE",
            _ => "FILE",
        };
    }
}

public sealed partial class AssistantItem : ChatItem
{
    public required string MessageId { get; init; }

    [ObservableProperty]
    public partial string Text { get; set; } = "";

    [ObservableProperty]
    public partial string CopyLabel { get; set; } = "copy";

    /// <summary>True while this reply is still arriving: shows the small blocks under it.</summary>
    [ObservableProperty]
    public partial bool Streaming { get; set; }

    public bool HasText => Text.Length > 0;

    /// <summary>Anything to show in the footer row — the copy action or the streaming blocks.
    /// The row is fixed-height once visible, so it never pops the layout when streaming ends.</summary>
    public bool HasFooter => HasText || Streaming;

    partial void OnTextChanged(string value)
    {
        OnPropertyChanged(nameof(HasText));
        OnPropertyChanged(nameof(HasFooter));
    }

    partial void OnStreamingChanged(bool value) => OnPropertyChanged(nameof(HasFooter));

    [RelayCommand]
    private async Task Copy()
    {
        var package = new DataPackage();
        package.SetText(Text);
        Clipboard.SetContent(package);
        Hermes.Services.Sounds.Play("copy");
        CopyLabel = "copied";
        await Task.Delay(1200);
        CopyLabel = "copy";
    }
}

/// <summary>A line from the app itself (the output of a slash command), not from Hermes.</summary>
public sealed class NoteItem : ChatItem
{
    public required string Text { get; init; }
}

/// <summary>One completion offered while typing a slash command.</summary>
public sealed class SlashSuggestion(string text, string display, string? meta, Action<SlashSuggestion> apply)
{
    private ICommand? _apply;

    public string Text { get; } = text;
    public string Display { get; } = display;
    public string Meta { get; } = meta ?? "";
    public ICommand ApplyCommand => _apply ??= new RelayCommand(() => apply(this));
}

/// <summary>One line inside a "Worked for N seconds" fold: a thought, or a tool call.</summary>
public sealed partial class WorkEntry : ObservableObject
{
    public required bool IsTool { get; init; }
    public string CallId { get; init; } = "";
    public string Name { get; init; } = "";

    [ObservableProperty]
    public partial string Text { get; set; } = "";

    [ObservableProperty]
    public partial string? Result { get; set; }

    [ObservableProperty]
    public partial bool Done { get; set; }

    [ObservableProperty]
    public partial bool DetailsExpanded { get; set; }

    [ObservableProperty]
    public partial bool ShowAllDetails { get; set; }

    /// <summary>The output exists on the bridge but was left out of the history; it loads when the entry opens.</summary>
    public bool Pending { get; set; }

    /// <summary>Fetches a pending output by tool call id (set by the chat that owns the history).</summary>
    public static Func<string, Task<string?>>? LoadOutput { get; set; }

    public string DetailsTitle => $"{(DetailsExpanded ? "▾" : "▸")} {Title}";
    public int DetailMaxLines => ShowAllDetails ? 0 : 8;
    public string MoreDetailsLabel => ShowAllDetails ? "Show less" : "Show full details";
    public bool HasLongDetails => Text.Length > 600 || (Result?.Length ?? 0) > 600 || Text.Count(c => c == '\n') > 7 || (Result?.Count(c => c == '\n') ?? 0) > 7;
    partial void OnTextChanged(string value) => OnPropertyChanged(nameof(HasLongDetails));
    partial void OnResultChanged(string? value) => OnPropertyChanged(nameof(HasLongDetails));
    partial void OnDetailsExpandedChanged(bool value)
    {
        OnPropertyChanged(nameof(DetailsTitle));
        if (value && Pending && string.IsNullOrEmpty(Result) && LoadOutput is { } load) _ = FetchOutputAsync(load);
    }

    private async Task FetchOutputAsync(Func<string, Task<string?>> load)
    {
        Pending = false;
        Result = "Loading output…";
        try { Result = await load(CallId) ?? ""; }
        catch { Result = ""; }
    }
    partial void OnShowAllDetailsChanged(bool value) { OnPropertyChanged(nameof(DetailMaxLines)); OnPropertyChanged(nameof(MoreDetailsLabel)); }
    [RelayCommand] private void ToggleDetails() => DetailsExpanded = !DetailsExpanded;
    [RelayCommand] private void ToggleMoreDetails() => ShowAllDetails = !ShowAllDetails;

    public bool IsThought => !IsTool;
    public string Title => Name == "hermes_delegated_agent" ? "Delegated agent" : Name.StartsWith("hermes_", StringComparison.Ordinal) ? Name[7..] : Name;
}

public sealed partial class WorkItem : ChatItem
{
    public static readonly string[] KaomojiFrames =
    [
        "(ᵔ_ᵔ) reasoning…",
        "(¬‿¬) scheming politely…",
        "(•‿•) consulting the void…",
        "(◔_◔) squinting at the pixels…",
        "(•̀ᴗ•́)و flexing both brain cells…",
        "(°_°) pretending to know what's going on…",
        "( ˙꒳˙ ) connecting questionable dots…",
        "(ง •̀_•́)ง overthinking professionally…",
        "( ˘▾˘ ) brewing a hot take…",
        "(◉_◉) staring intensely at tokens…",
        "(☞ﾟヮﾟ)☞ cooking something up…",
        "(¬_¬\") reading the fine print…",
        "(✧ω✧) having an idea (dangerous)…",
        "( •_•)>⌐■-■ locking in…",
        "(⌐■_■) locked in…",
        "(づ｡◕‿‿◕｡)づ herding electrons…",
        "(；一_一) double-checking my own math…",
        "(´･_･`) asking the rubber duck…",
        "(╯°□°)╯︵ ┻━┻ debugging reality…",
        "┬─┬ノ( º _ ºノ) putting the table back…",
    ];

    public static string KaomojiForTool(string rawName)
    {
        var name = rawName.StartsWith("hermes_", StringComparison.Ordinal) ? rawName[7..] : rawName;
        return name switch
        {
            "read_file" or "search_files" or "skill_view" or "skills_list" => "(◔_◔) snooping through files…",
            "terminal" or "execute_code" => "(°_°) poking the terminal…",
            "patch" or "write_file" => "(•̀ᴗ•́)و performing code surgery…",
            "web_search" or "web_extract" => "(•‿•) scouring the internet…",
            "browser_exec" or "browser_navigate" or "browser_click" or "browser_snapshot" => "(◉_◉) clicking around in the dark…",
            "media_watch" or "vision_analyze" or "video_analyze" => "(✧ω✧) watching closely…",
            "image_generate" => "(ง •̀_•́)ง painting with math…",
            "delegated_agent" or "delegate_task" => "(¬‿¬) delegating the hard part…",
            _ => $"(ᵔ_ᵔ) {name.Replace('_', ' ')}…",
        };
    }

    public ObservableCollection<WorkEntry> Entries { get; } = [];
    public DateTime StartedAt { get; init; } = DateTime.UtcNow;

    /// <summary>False for stored history rows that carry no timestamps, so no duration is claimed.</summary>
    public bool HasTimes { get; init; } = true;

    private int _kaomojiIndex;
    private DateTime _statusHoldUntil = DateTime.MinValue;

    [ObservableProperty]
    public partial bool Live { get; set; } = true;

    [ObservableProperty]
    public partial bool IsExpanded { get; set; }

    [ObservableProperty]
    public partial string Label { get; set; } = KaomojiFrames[0];

    public void SetLiveStatus(string? text)
    {
        if (!Live) return;
        var clean = (text ?? "").Trim();
        if (clean.Length == 0)
        {
            _statusHoldUntil = DateTime.MinValue;
            return;
        }
        Label = clean;
        _statusHoldUntil = DateTime.UtcNow.AddSeconds(5);
    }

    public void SetToolStatus(string toolName)
    {
        if (!Live) return;
        Label = KaomojiForTool(toolName);
        _statusHoldUntil = DateTime.UtcNow.AddSeconds(4);
    }

    public void AdvanceKaomoji()
    {
        if (!Live || DateTime.UtcNow < _statusHoldUntil) return;
        _kaomojiIndex = (_kaomojiIndex + 1) % KaomojiFrames.Length;
        Label = KaomojiFrames[_kaomojiIndex];
    }

    [RelayCommand]
    private void Toggle() => IsExpanded = !IsExpanded;

    public void Finish(DateTime? endedAt = null)
    {
        if (!Live) return;
        Live = false;
        var seconds = Math.Max(1, (int)Math.Round(((endedAt ?? DateTime.UtcNow) - StartedAt).TotalSeconds));
        var tools = Entries.Count(e => e.IsTool);
        Label = tools == 0 ? $"Thought for {Duration(seconds)}" : $"Worked for {Duration(seconds)}";
    }

    public void FinishUntimed()
    {
        Live = false;
        var tools = Entries.Count(e => e.IsTool);
        Label = tools == 0 ? "Thought" : tools == 1 ? "Used 1 tool" : $"Used {tools} tools";
    }

    public static string Duration(int seconds)
    {
        if (seconds < 60) return seconds == 1 ? "1 second" : $"{seconds} seconds";
        var minutes = seconds / 60;
        var rest = seconds % 60;
        var head = minutes == 1 ? "1 minute" : $"{minutes} minutes";
        return rest == 0 ? head : $"{head} {rest} s";
    }
}

public sealed class PromptChoice(string label, string value, Func<string, string, Task> answer)
{
    public string Label { get; } = label;
    public ICommand Command { get; } = new AsyncRelayCommand(() => answer(value, label));
}

/// <summary>An approval or a question from the agent, answered inline.</summary>
public sealed partial class PromptItem : ChatItem
{
    public required string Kind { get; init; }
    public required string PromptId { get; init; }
    public int? Generation { get; init; }
    public required string Question { get; init; }
    public string Detail { get; init; } = "";
    public bool HasDetail => Detail.Length > 0;
    public bool AllowsFreeText => Kind == "clarify";
    public List<PromptChoice> Choices { get; } = [];

    [ObservableProperty]
    public partial string FreeText { get; set; } = "";

    [ObservableProperty]
    public partial string? Answer { get; set; }

    [ObservableProperty]
    public partial string? Error { get; set; }

    public bool HasError => !string.IsNullOrEmpty(Error);
    public bool IsOpen => Answer is null;
    public bool IsAnswered => Answer is not null;

    partial void OnErrorChanged(string? value) => OnPropertyChanged(nameof(HasError));

    partial void OnAnswerChanged(string? value)
    {
        OnPropertyChanged(nameof(IsOpen));
        OnPropertyChanged(nameof(IsAnswered));
    }

    public Func<string, string, Task>? Responder { get; set; }

    [RelayCommand]
    private Task SendFreeText() => string.IsNullOrWhiteSpace(FreeText) || Responder is null ? Task.CompletedTask : Responder(FreeText.Trim(), FreeText.Trim());
}

/// <summary>A generated interactive card, rendered in a sandboxed WebView2.</summary>
public sealed class ActivityItem : ChatItem
{
    public required string MessageId { get; init; }
    public required System.Text.Json.Nodes.JsonObject Content { get; init; }
}

/// <summary>A live browser viewport card showing the agent's active browser with full-screen takeover.</summary>
public sealed class BrowserLiveItem : ChatItem
{
    public required string MessageId { get; init; }
    public required System.Text.Json.Nodes.JsonObject Content { get; init; }
}

/// <summary>A gateway-injected machinery notice (process completion, cron wake…): one dim line
/// that expands to the raw payload. Never something the user typed.</summary>
public sealed partial class SystemItem : ChatItem
{
    public required string Summary { get; init; }
    public string Detail { get; init; } = "";

    /// <summary>The history id (`h-<rowId>`) when this notice came from the stored transcript.</summary>
    public string? MessageId { get; init; }

    public bool HasDetail => Detail.Length > 0;

    [ObservableProperty]
    public partial bool IsExpanded { get; set; }

    [RelayCommand]
    private void Toggle() => IsExpanded = !IsExpanded;
}
