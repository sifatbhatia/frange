using System.Collections.ObjectModel;
using System.Text.Json;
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

    /// <summary>True until the reply ends or another transcript segment begins.</summary>
    [ObservableProperty]
    public partial bool Streaming { get; set; }

    public bool HasText => Text.Length > 0;

    partial void OnTextChanged(string oldValue, string newValue)
    {
        if ((oldValue.Length == 0) != (newValue.Length == 0)) OnPropertyChanged(nameof(HasText));
    }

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

    public string DetailsTitle => $"{(DetailsExpanded ? "▾" : "▸")} {ToolPresentation.Title(ToolKey)}";
    private string ToolKey => Name.StartsWith("hermes_", StringComparison.Ordinal) ? Name[7..] : Name;
    public string ToolStatus => !Done ? "Running" : ToolPresentation.Failed(Result) ? "Failed" : "Done";
    public string RawArguments => ToolPresentation.RedactedDetails(Text);
    public string RawResult => ToolPresentation.RedactedDetails(Result);
    public string MoreDetailsLabel => ShowAllDetails ? "Hide raw details" : "Show raw details";
    public IReadOnlyList<ToolLine> Lines => DetailsExpanded && IsTool ? ToolPresentation.Lines(ToolKey, Text, Result) : [];
    partial void OnTextChanged(string value)
    {
        if (DetailsExpanded) OnPropertyChanged(nameof(Lines));
        if (ShowAllDetails) OnPropertyChanged(nameof(RawArguments));
    }

    partial void OnResultChanged(string? value)
    {
        if (DetailsExpanded) OnPropertyChanged(nameof(Lines));
        if (ShowAllDetails) OnPropertyChanged(nameof(RawResult));
        OnPropertyChanged(nameof(ToolStatus));
    }

    partial void OnDoneChanged(bool value) => OnPropertyChanged(nameof(ToolStatus));
    partial void OnDetailsExpandedChanged(bool value)
    {
        OnPropertyChanged(nameof(DetailsTitle));
        OnPropertyChanged(nameof(Lines));
        if (!value) ShowAllDetails = false;
        if (value && Pending && string.IsNullOrEmpty(Result) && LoadOutput is { } load) _ = FetchOutputAsync(load);
    }

    private async Task FetchOutputAsync(Func<string, Task<string?>> load)
    {
        Pending = false;
        Result = "Loading output…";
        try { Result = await load(CallId) ?? ""; }
        catch { Result = ""; }
    }
    partial void OnShowAllDetailsChanged(bool value) => OnPropertyChanged(nameof(MoreDetailsLabel));
    [RelayCommand] private void ToggleDetails() => DetailsExpanded = !DetailsExpanded;
    [RelayCommand] private void ToggleMoreDetails() => ShowAllDetails = !ShowAllDetails;

    public bool IsThought => !IsTool;
    public string Title => Name == "hermes_delegated_agent" ? "Delegated agent" : ToolKey;
}

internal static class Fringes
{
    private static readonly JsonElement Collection = Load();

    private static JsonElement Load()
    {
        using var source = typeof(Fringes).Assembly.GetManifestResourceStream("Interfrange.Kaomoji");
        return JsonSerializer.Deserialize<JsonElement>(source!);
    }

    public static IEnumerable<string> Lines(string phase) =>
        Collection.GetProperty(phase).EnumerateArray().Select(line => line.GetString()!);

    public static string? Tool(string name) =>
        Collection.GetProperty("tools").TryGetProperty(name, out var text) ? text.GetString() : null;
}

/// <summary>One small companion in the header. Status-only events never create transcript rows.</summary>
public sealed partial class RunPresence : ObservableObject
{
    private static readonly string[] Thinking =
    [
        .. Fringes.Lines("thinking"),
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
        "(｡･ω･｡) following a hunch…",
        "( •̀ ω •́ )✧ sharpening a pencil…",
        "(っ˘ω˘ς ) quietly percolating…",
        "( •_•)ノ untangling a few knots…",
        "(´• ω •`) looking for the loose end…",
        "(ノ・ω・)ノ sorting tiny ideas…",
        "φ(．．) taking mental notes…",
        "(￣ω￣) listening for the click…",
        "(๑•̀ㅂ•́)و✧ lining up the pieces…",
        "(つ✧ω✧)つ summoning a thought…",
        "(・へ・) turning it sideways…",
        "(っ˘ڡ˘ς) letting it simmer…",
        "( ˙꒳˙ ) counting parentheses…",
        "(o˘◡˘o) thinking in lowercase…",
        "( •̀ᴗ•́ )و following the thread…",
        "(ง'̀-'́)ง wrestling a semicolon…",
    ];

    private static readonly string[] Writing =
    [
        .. Fringes.Lines("writing"),
        "φ(．．) writing…", "(っ•̀ω•́)っ typing…", "( •̀ᴗ•́ )و finding the words…",
        "( ˘͈ ᵕ ˘͈ ) putting it on paper…", "✎(･ω･ ) drafting…", "(｡•̀ᴗ-)✧ writing…",
    ];

    private static readonly string[] Ready = [.. Fringes.Lines("complete"), "(＾▽＾) done", "(•̀ᴗ•́)و ready", "(⌐■_■) done", "(´▽`ʃ♡ƪ) ready", "(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧ done"];
    private static readonly string Approval = Fringes.Lines("approval").Single();
    private static readonly string Question = Fringes.Lines("question").Single();

    private static string Tool(string rawName)
    {
        var name = rawName.ToLowerInvariant();
        if (name.StartsWith("hermes_", StringComparison.Ordinal)) name = name[7..];
        if (Fringes.Tool(name) is { } label) return label;
        return name switch
        {
            "read" or "read_file" or "skill_view" => "(◔_◔) reading the fine print…",
            "search_files" or "glob" or "grep" or "skills_list" or "list_directory" => "(・_・ヾ looking through files…",
            "terminal" or "execute_code" or "shell" or "bash" or "powershell" => "(°_°) poking the terminal…",
            "edit" or "write" or "apply_patch" or "patch" or "write_file" => "(•̀ᴗ•́)و performing code surgery…",
            "run_tests" or "test" => "(ง •̀_•́)ง running checks…",
            "memory" or "memory_search" => "( ˘ω˘ ) flipping through memories…",
            "todo" or "todo_write" => "φ(．．) updating the list…",
            "web_search" or "web_extract" => "(•‿•) scouring the internet…",
            "browser_exec" or "browser_navigate" or "browser_click" or "browser_snapshot" => "(◉_◉) clicking around in the dark…",
            "media_watch" or "vision_analyze" or "video_analyze" => "(✧ω✧) watching closely…",
            "image_generate" => "(ง •̀_•́)ง painting with math…",
            "delegated_agent" or "delegate_task" or "run_subagent" => "(¬‿¬) calling in a friend…",
            _ => $"(ᵔ_ᵔ) {name.Replace('_', ' ')}…",
        };
    }

    private int _frame;
    private int _lastRotation;
    private bool _writing;
    private string? _status;
    private string? _request;
    private int _holdUntil;
    private bool _running;

    [ObservableProperty] public partial string Label { get; private set; } = "";
    [ObservableProperty] public partial string Elapsed { get; private set; } = "";
    [ObservableProperty] public partial bool Working { get; private set; }
    [ObservableProperty] public partial bool NeedsAnswer { get; private set; }
    [ObservableProperty] public partial bool Complete { get; private set; }
    public bool Visible => Label.Length != 0;
    partial void OnLabelChanged(string oldValue, string newValue)
    {
        if ((oldValue.Length == 0) != (newValue.Length == 0)) OnPropertyChanged(nameof(Visible));
    }

    public void Begin()
    {
        _running = true;
        Complete = _writing = false;
        _lastRotation = 0;
        _frame = Random.Shared.Next(Thinking.Length);
        _status = null;
        Elapsed = "0:00";
        Refresh();
    }

    public void Tick(int seconds, bool animate)
    {
        if (!_running) return;
        Elapsed = $"{seconds / 60}:{seconds % 60:00}";
        if (seconds >= _holdUntil) _status = null;
        if (animate && seconds - _lastRotation >= 4 && _request is null && _status is null)
        {
            _lastRotation = seconds;
            _frame++;
        }
        Refresh();
    }

    public void SetStatus(string? text, int seconds, bool tool = false)
    {
        if (!_running) return;
        _writing = false;
        _status = string.IsNullOrWhiteSpace(text) ? null : tool ? Tool(text) : text.Trim();
        _holdUntil = seconds + 5;
        Refresh();
    }

    public void Write()
    {
        if (!_running || _writing) return;
        _writing = true;
        _status = null;
        Refresh();
    }

    public void SetRequest(string? kind)
    {
        _request = kind;
        if (kind is not null) Complete = false;
        Refresh();
    }

    public void End(bool completed = false)
    {
        _running = false;
        Complete = completed && _request is null;
        if (!Complete) Elapsed = "";
        Refresh();
    }

    private void Refresh()
    {
        NeedsAnswer = _request is not null;
        Working = _running && !NeedsAnswer;
        Label = _request switch
        {
            "approval" => Approval,
            not null => Question,
            _ when Complete => Ready[_frame % Ready.Length],
            _ when !_running => "",
            _ => _status ?? (_writing ? Writing[_frame % Writing.Length] : Thinking[_frame % Thinking.Length]),
        };
    }
}

public sealed partial class WorkItem : ChatItem
{
    public ObservableCollection<WorkEntry> Entries { get; } = [];
    public DateTime StartedAt { get; init; } = DateTime.UtcNow;

    /// <summary>False for stored history rows that carry no timestamps, so no duration is claimed.</summary>
    public bool HasTimes { get; init; } = true;

    [ObservableProperty]
    public partial bool Live { get; set; } = true;

    [ObservableProperty]
    public partial bool IsExpanded { get; set; }

    [ObservableProperty]
    public partial string Label { get; set; } = "Thinking…";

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
    public Comparison? Comparison { get; set; }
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
