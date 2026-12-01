using System.Collections.ObjectModel;
using System.Text.Json.Nodes;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Hermes.Models;
using Hermes.Services;

namespace Hermes.ViewModels;

/// <summary>One conversation: turns the bridge's AG-UI event stream into the items the page shows.</summary>
public sealed partial class ChatViewModel(BridgeClient bridge) : ObservableObject
{
    private static string NewId() => "c-" + Guid.NewGuid().ToString("N")[..16];

    private CancellationTokenSource? _cts;
    private WorkItem? _work;
    private WorkEntry? _thought;
    private readonly Dictionary<string, AssistantItem> _messages = [];
    private readonly Dictionary<string, WorkEntry> _tools = [];
    private readonly Dictionary<string, (string Name, System.Text.StringBuilder Args)> _prompts = [];
    private readonly Dictionary<string, PromptItem> _promptItems = [];

    public BridgeClient Bridge { get; } = bridge;
    public string ThreadId { get; private set; } = NewId();
    public ObservableCollection<ChatItem> Items { get; } = [];

    /// <summary>Raised after every change to the transcript so the page can keep the latest line in view.</summary>
    public event Action? Updated;

    [ObservableProperty]
    public partial string Draft { get; set; } = "";

    [ObservableProperty]
    public partial bool IsRunning { get; set; }

    [ObservableProperty]
    public partial string ModelName { get; set; } = "Model";

    [ObservableProperty]
    public partial string? Error { get; set; }

    public bool CanSend => !IsRunning && !string.IsNullOrWhiteSpace(Draft);
    public bool HasError => !string.IsNullOrEmpty(Error);
    public bool IsEmpty => Items.Count == 0;

    partial void OnDraftChanged(string value) => OnPropertyChanged(nameof(CanSend));
    partial void OnErrorChanged(string? value) => OnPropertyChanged(nameof(HasError));
    partial void OnIsRunningChanged(bool value) => OnPropertyChanged(nameof(CanSend));

    public async Task InitAsync()
    {
        Items.CollectionChanged += (_, _) => OnPropertyChanged(nameof(IsEmpty));
        try
        {
            var options = await Bridge.ModelOptionsAsync();
            ModelName = ModelNames.Pretty(options["model"]?.GetValue<string>());
        }
        catch
        {
            // The label is cosmetic; the first run still works.
        }
    }

    public void NewChat()
    {
        _cts?.Cancel();
        ThreadId = NewId();
        Items.Clear();
        _messages.Clear();
        _tools.Clear();
        _prompts.Clear();
        _promptItems.Clear();
        _work = null;
        _thought = null;
        Error = null;
        IsRunning = false;
    }

    [RelayCommand]
    private async Task SendAsync()
    {
        var text = Draft.Trim();
        if (text.Length == 0 || IsRunning) return;
        Draft = "";
        Error = null;
        Items.Add(new UserItem { Text = text });
        await RunAsync(JsonValue.Create(text)!);
    }

    [RelayCommand]
    private async Task StopAsync()
    {
        _cts?.Cancel();
        try { await Bridge.InterruptAsync(ThreadId); } catch { /* the run is already cancelled locally */ }
    }

    private async Task RunAsync(JsonNode content)
    {
        IsRunning = true;
        _cts = new CancellationTokenSource();
        try
        {
            await foreach (var ev in Bridge.RunAsync(ThreadId, content, _cts.Token))
            {
                Handle(ev);
                Updated?.Invoke();
            }
        }
        catch (OperationCanceledException)
        {
            // Stopped by the user.
        }
        catch (Exception e)
        {
            Error = e.Message;
        }
        finally
        {
            CloseWork();
            IsRunning = false;
            Updated?.Invoke();
        }
    }

    private void CloseWork()
    {
        _work?.Finish();
        _work = null;
        _thought = null;
    }

    private WorkItem EnsureWork()
    {
        if (_work is { Live: true }) return _work;
        _work = new WorkItem();
        // Hermes opens the reply before it starts thinking: keep the fold above an answer that has not begun.
        if (Items.Count > 0 && Items[^1] is AssistantItem { Text.Length: 0 }) Items.Insert(Items.Count - 1, _work);
        else Items.Add(_work);
        return _work;
    }

    private void Handle(JsonObject ev)
    {
        switch (ev["type"]?.GetValue<string>())
        {
            case "TEXT_MESSAGE_START":
            {
                CloseWork();
                var id = ev["messageId"]?.GetValue<string>() ?? Guid.NewGuid().ToString();
                var item = new AssistantItem { MessageId = id };
                _messages[id] = item;
                Items.Add(item);
                break;
            }
            case "TEXT_MESSAGE_CONTENT":
                if (ev["messageId"]?.GetValue<string>() is { } mid && _messages.TryGetValue(mid, out var message))
                {
                    var delta = ev["delta"]?.GetValue<string>() ?? "";
                    // The answer has started, so the thinking is over: freeze its duration now.
                    if (delta.Length > 0) CloseWork();
                    message.Text += delta;
                }
                break;

            case "REASONING_MESSAGE_START":
                _thought = new WorkEntry { IsTool = false };
                EnsureWork().Entries.Add(_thought);
                break;
            case "REASONING_MESSAGE_CONTENT":
                if (_thought is null)
                {
                    _thought = new WorkEntry { IsTool = false };
                    EnsureWork().Entries.Add(_thought);
                }
                _thought.Text += ev["delta"]?.GetValue<string>() ?? "";
                break;
            case "REASONING_MESSAGE_END":
                _thought = null;
                break;

            case "TOOL_CALL_START":
            {
                var id = ev["toolCallId"]!.GetValue<string>();
                var name = ev["toolCallName"]?.GetValue<string>() ?? "tool";
                if (name.StartsWith("hermes_prompt_", StringComparison.Ordinal))
                {
                    _prompts[id] = (name, new System.Text.StringBuilder());
                    break;
                }
                _thought = null;
                var entry = new WorkEntry { IsTool = true, CallId = id, Name = name };
                _tools[id] = entry;
                EnsureWork().Entries.Add(entry);
                break;
            }
            case "TOOL_CALL_ARGS":
            {
                var id = ev["toolCallId"]!.GetValue<string>();
                var delta = ev["delta"]?.GetValue<string>() ?? "";
                if (_prompts.TryGetValue(id, out var prompt)) prompt.Args.Append(delta);
                else if (_tools.TryGetValue(id, out var tool)) tool.Text += delta;
                break;
            }
            case "TOOL_CALL_END":
                if (ev["toolCallId"]?.GetValue<string>() is { } endId && _prompts.Remove(endId, out var done))
                    AddPrompt(done.Name, done.Args.ToString());
                break;
            case "TOOL_CALL_RESULT":
                if (ev["toolCallId"]?.GetValue<string>() is { } rid && _tools.TryGetValue(rid, out var finished))
                {
                    finished.Result = ev["content"]?.GetValue<string>();
                    finished.Done = true;
                }
                break;

            case "CUSTOM" when ev["name"]?.GetValue<string>() == "hermes.request.settled":
                if (ev["value"]?["promptId"]?.GetValue<string>() is { } settled && _promptItems.TryGetValue(settled, out var item2) && item2.IsOpen)
                    item2.Answer = "handled on another device";
                break;

            case "RUN_ERROR":
                Error = ev["message"]?.GetValue<string>() ?? "The run failed.";
                break;
        }
    }

    private void AddPrompt(string toolName, string argsJson)
    {
        JsonObject? args;
        try { args = JsonNode.Parse(argsJson) as JsonObject; } catch { return; }
        if (args is null) return;

        var promptId = (args["promptId"] ?? args["prompt_id"] ?? args["request_id"])?.ToString();
        if (string.IsNullOrEmpty(promptId)) return;
        var isApproval = toolName.EndsWith("approval", StringComparison.Ordinal);
        var kind = isApproval ? "approval" : "clarify";
        var generation = args["execution_generation"]?.GetValue<int>();

        CloseWork();
        var item = new PromptItem
        {
            Kind = kind,
            PromptId = promptId,
            Generation = generation,
            Question = isApproval
                ? (args["description"]?.GetValue<string>() is { Length: > 0 } d ? d : "Hermes wants to run something")
                : (args["question"]?.GetValue<string>() ?? "Hermes has a question"),
            Detail = isApproval ? (args["command"] ?? args["path"] ?? args["host"] ?? args["label"])?.ToString() ?? "" : "",
        };
        item.Responder = async (value, label) =>
        {
            item.Error = null;
            try
            {
                await Bridge.RespondPromptAsync(ThreadId, kind, promptId, value, generation);
                item.Answer = isApproval ? (value == "deny" ? "denied" : $"approved — {label.ToLowerInvariant()}") : $"answered — {label}";
            }
            catch (Exception e)
            {
                item.Error = e.Message.Contains("stale", StringComparison.OrdinalIgnoreCase) ? "This request has expired." : e.Message;
            }
        };

        if (isApproval)
        {
            var offered = (args["choices"] as JsonArray)?.Select(c => c?.GetValue<string>()).Where(c => c is not null).Cast<string>().ToList()
                          ?? ["once", "deny"];
            var labels = new Dictionary<string, string> { ["once"] = "Allow once", ["session"] = "Allow for this session", ["always"] = "Always allow", ["deny"] = "Deny" };
            foreach (var choice in new[] { "once", "session", "always", "deny" }.Where(offered.Contains))
                item.Choices.Add(new PromptChoice(labels[choice], choice, item.Responder));
        }
        else
        {
            var choices = args["choices"] as JsonArray ?? (args["questions"] as JsonArray)?.FirstOrDefault()?["choices"] as JsonArray;
            foreach (var choice in choices ?? [])
                if (choice?.GetValue<string>() is { } text) item.Choices.Add(new PromptChoice(text, text, item.Responder));
        }

        _promptItems[promptId] = item;
        Items.Add(item);
    }
}
