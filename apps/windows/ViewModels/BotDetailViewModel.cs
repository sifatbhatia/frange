using System.Collections.ObjectModel;
using System.Text.Json.Nodes;
using CommunityToolkit.Mvvm.ComponentModel;
using Hermes.Models;
using Hermes.Services;

namespace Hermes.ViewModels;

/// <summary>One bot's first-class control surface: persona, capability, presence, and the visible cron store.</summary>
public sealed partial class BotDetailViewModel : ObservableObject
{
    private readonly BridgeClient _bridge;
    private readonly BotPresenceService _presence;
    private string? _cronMutationProfile;
    private JsonArray? _loadedFallbacks;
    private string _loadedFallbackProvider = "";
    private string _loadedFallbackModel = "";
    private bool _configLoaded;

    public BotDetailViewModel(BridgeClient bridge, string profile, string title, string? canonicalId)
    {
        _bridge = bridge;
        _presence = new BotPresenceService(bridge);
        Profile = profile;
        Title = title;
        CanonicalId = canonicalId;
        CronNote = "Loading cron jobs…";
    }

    public string Profile { get; }
    public string ProfileText => $"profile  ·  {Profile}";
    public string? CanonicalId { get; private set; }

    [ObservableProperty] public partial string Title { get; set; }
    [ObservableProperty] public partial string Description { get; set; } = "";
    [ObservableProperty] public partial string ModelText { get; set; } = "";
    [ObservableProperty] public partial string Soul { get; set; } = "";
    [ObservableProperty] public partial string? Error { get; set; }
    [ObservableProperty] public partial bool IsLoading { get; set; } = true;
    [ObservableProperty] public partial BotPresenceState Presence { get; set; } = BotPresenceState.Unknown;
    [ObservableProperty] public partial bool SkillsExpanded { get; set; }
    [ObservableProperty] public partial bool ToolsetsExpanded { get; set; }
    [ObservableProperty] public partial bool McpExpanded { get; set; }
    [ObservableProperty] public partial bool CronExpanded { get; set; } = true;
    [ObservableProperty] public partial bool SoulExpanded { get; set; }
    [ObservableProperty] public partial bool EditorExpanded { get; set; }
    [ObservableProperty] public partial bool CreateExpanded { get; set; }
    [ObservableProperty] public partial string EditProvider { get; set; } = "";
    [ObservableProperty] public partial string EditModel { get; set; } = "";
    [ObservableProperty] public partial string EditFallbackProvider { get; set; } = "";
    [ObservableProperty] public partial string EditFallbackModel { get; set; } = "";
    [ObservableProperty] public partial string EditSoul { get; set; } = "";
    [ObservableProperty] public partial bool EditSeatable { get; set; } = true;
    [ObservableProperty] public partial bool IsSavingConfig { get; set; }
    [ObservableProperty] public partial string? ConfigStatus { get; set; }
    [ObservableProperty] public partial string NewBotName { get; set; } = "";
    [ObservableProperty] public partial string NewBotProvider { get; set; } = "nvidia";
    [ObservableProperty] public partial string NewBotModel { get; set; } = "nvidia/nemotron-3.5-lightning-30b-a3b";
    [ObservableProperty] public partial string NewBotFallbackProvider { get; set; } = "openai-codex";
    [ObservableProperty] public partial string NewBotFallbackModel { get; set; } = "gpt-6-luna";
    [ObservableProperty] public partial string NewBotSoul { get; set; } = "";
    [ObservableProperty] public partial bool NewBotSeatable { get; set; } = true;
    [ObservableProperty] public partial bool IsCreatingBot { get; set; }
    [ObservableProperty] public partial string? CreateStatus { get; set; }
    [ObservableProperty] public partial string CronNote { get; set; }

    public ObservableCollection<BotSkillEntry> Skills { get; } = [];
    public ObservableCollection<BotToolsetEntry> Toolsets { get; } = [];
    public ObservableCollection<BotMcpServerEntry> McpServers { get; } = [];
    public ObservableCollection<BotCronJob> CronJobs { get; } = [];

    public bool HasError => !string.IsNullOrWhiteSpace(Error);
    public bool HasConfigStatus => !string.IsNullOrWhiteSpace(ConfigStatus);
    public bool HasCreateStatus => !string.IsNullOrWhiteSpace(CreateStatus);
    public bool CanSaveConfig => !IsSavingConfig && _configLoaded;
    public bool CanCreateBot => !IsCreatingBot && !string.IsNullOrWhiteSpace(NewBotName);
    public bool HasDescription => Description.Trim().Length > 0;
    public bool HasSoul => Soul.Trim().Length > 0;
    public bool HasSkills => Skills.Count > 0;
    public bool HasToolsets => Toolsets.Count > 0;
    public bool HasMcpServers => McpServers.Count > 0;
    public bool HasCronJobs => CronJobs.Count > 0;
    public string PresenceText => Presence switch
    {
        BotPresenceState.Working => "working",
        BotPresenceState.NeedsAnswer => "needs an answer",
        BotPresenceState.Idle => "idle",
        _ => "presence unknown",
    };
    public string SkillsHeader => Header("skills", Skills.Count);
    public string ToolsetsHeader => Header("toolsets", Toolsets.Count);
    public string McpHeader => Header("MCP servers", McpServers.Count);
    public string CronHeader => Header("cron jobs", CronJobs.Count);

    private static string Header(string label, int count) => count == 0 ? label.ToUpperInvariant() : $"{label.ToUpperInvariant()} · {count}";

    partial void OnErrorChanged(string? value) => OnPropertyChanged(nameof(HasError));
    partial void OnConfigStatusChanged(string? value) => OnPropertyChanged(nameof(HasConfigStatus));
    partial void OnCreateStatusChanged(string? value) => OnPropertyChanged(nameof(HasCreateStatus));
    partial void OnIsSavingConfigChanged(bool value) => OnPropertyChanged(nameof(CanSaveConfig));
    partial void OnIsCreatingBotChanged(bool value) => OnPropertyChanged(nameof(CanCreateBot));
    partial void OnNewBotNameChanged(string value) => OnPropertyChanged(nameof(CanCreateBot));
    partial void OnDescriptionChanged(string value) => OnPropertyChanged(nameof(HasDescription));
    partial void OnSoulChanged(string value) => OnPropertyChanged(nameof(HasSoul));
    partial void OnPresenceChanged(BotPresenceState value) => OnPropertyChanged(nameof(PresenceText));

    public async Task LoadAsync(bool refreshPresence = true)
    {
        IsLoading = true;
        Error = null;
        var work = refreshPresence
            ? Task.WhenAll(LoadProfileAsync(), LoadConfigAsync(), LoadCronAsync(), RefreshPresenceAsync())
            : Task.WhenAll(LoadProfileAsync(), LoadConfigAsync(), LoadCronAsync());
        await work;
        IsLoading = false;
    }

    private async Task LoadConfigAsync()
    {
        try
        {
            var cfg = await _bridge.BotConfigAsync(Profile);
            EditProvider = cfg["provider"]?.GetValue<string>() ?? "";
            EditModel = cfg["model"]?.GetValue<string>() ?? "";
            EditSoul = cfg["soul"]?.GetValue<string>() ?? Soul;
            EditSeatable = cfg["seatable"]?.GetValue<bool>() ?? true;
            _loadedFallbacks = cfg["fallbackProviders"] is JsonArray arr ? (JsonArray)arr.DeepClone() : new JsonArray();
            if (_loadedFallbacks.Count > 0 && _loadedFallbacks[0] is JsonObject fb)
            {
                EditFallbackProvider = fb["provider"]?.GetValue<string>() ?? "";
                EditFallbackModel = fb["model"]?.GetValue<string>() ?? "";
            }
            else
            {
                EditFallbackProvider = "";
                EditFallbackModel = "";
            }
            _loadedFallbackProvider = EditFallbackProvider;
            _loadedFallbackModel = EditFallbackModel;
            _configLoaded = true;
            OnPropertyChanged(nameof(CanSaveConfig));
        }
        catch (Exception e)
        {
            _configLoaded = false;
            Error = $"Couldn’t load bot settings — {Errors.Friendly(e, _bridge)}";
            OnPropertyChanged(nameof(CanSaveConfig));
        }
    }

    public async Task SaveConfigAsync()
    {
        if (!CanSaveConfig) return;
        IsSavingConfig = true;
        ConfigStatus = null;
        Error = null;
        try
        {
            var body = new JsonObject
            {
                ["profile"] = Profile,
                ["soul"] = EditSoul,
                ["provider"] = EditProvider.Trim(),
                ["model"] = EditModel.Trim(),
                ["seatable"] = EditSeatable,
            };
            if (BotControlContracts.FallbacksForSave(
                    _configLoaded, _loadedFallbacks, _loadedFallbackProvider, _loadedFallbackModel,
                    EditFallbackProvider, EditFallbackModel) is { } fallbacks)
                body["fallbackProviders"] = fallbacks;
            await _bridge.SaveBotConfigAsync(body);
            Soul = EditSoul;
            ConfigStatus = "Saved persona, model & fallback.";
            await LoadProfileAsync();
        }
        catch (Exception e)
        {
            Error = $"Couldn’t save bot config — {Errors.Friendly(e, _bridge)}";
        }
        finally { IsSavingConfig = false; }
    }

    public async Task CreateBotAsync()
    {
        if (!CanCreateBot) return;
        IsCreatingBot = true;
        CreateStatus = null;
        Error = null;
        try
        {
            var body = new JsonObject
            {
                ["name"] = NewBotName.Trim().ToLowerInvariant(),
                ["provider"] = NewBotProvider.Trim(),
                ["model"] = NewBotModel.Trim(),
                ["soul"] = NewBotSoul,
                ["seatable"] = NewBotSeatable,
            };
            if (!string.IsNullOrWhiteSpace(NewBotFallbackProvider) && !string.IsNullOrWhiteSpace(NewBotFallbackModel))
            {
                body["fallbackProviders"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["provider"] = NewBotFallbackProvider.Trim(),
                        ["model"] = NewBotFallbackModel.Trim(),
                    },
                };
            }
            var res = await _bridge.CreateBotAsync(body);
            var createdName = res["profile"]?.GetValue<string>() ?? NewBotName.Trim().ToLowerInvariant();
            CreateStatus = $"Created @{createdName} (ready for DMs & rooms).";
            NewBotName = "";
            NewBotSoul = "";
        }
        catch (Exception e)
        {
            Error = $"Couldn’t create friend — {Errors.Friendly(e, _bridge)}";
        }
        finally { IsCreatingBot = false; }
    }

    private async Task LoadProfileAsync()
    {
        try
        {
            var result = await _bridge.RpcAsync("profiles.describe", new JsonObject { ["name"] = Profile }, null, 60_000);
            var detail = BotDetailParser.ParseProfile(result);
            Description = detail.Description;
            Soul = detail.Soul;
            ModelText = ModelLabel(detail);
            Replace(Skills, detail.Skills);
            Replace(Toolsets, detail.Toolsets);
            Replace(McpServers, detail.McpServers);
            OnPropertyChanged(nameof(HasSkills));
            OnPropertyChanged(nameof(HasToolsets));
            OnPropertyChanged(nameof(HasMcpServers));
            OnPropertyChanged(nameof(SkillsHeader));
            OnPropertyChanged(nameof(ToolsetsHeader));
            OnPropertyChanged(nameof(McpHeader));
        }
        catch (Exception e)
        {
            Error = $"Couldn’t load this bot — {Errors.Friendly(e, _bridge)}";
        }
    }

    private static string ModelLabel(BotProfileDetail detail)
    {
        var model = detail.ModelDefault;
        var provider = detail.ModelProvider;
        if (model is null && provider is null) return "inherits the profile default model";
        if (model is null) return $"provider {provider}";
        var pretty = ModelNames.Pretty(model);
        return provider is null ? $"{pretty}  ·  {model}" : $"{pretty}  ·  {provider}  ·  {model}";
    }

    private async Task LoadCronAsync()
    {
        try
        {
            JsonNode result;
            var list = new JsonObject { ["action"] = "list", ["include_disabled"] = true };
            try
            {
                // Newer gateways honor this scope directly; the current per-profile island refuses it for a
                // non-launch bot, and only then do we fall back to the honestly-labelled launch store.
                var scopedList = (JsonObject)list.DeepClone();
                scopedList["profile"] = Profile;
                result = await _bridge.RpcAsync("cron.manage", scopedList, null, 60_000);
            }
            catch (BridgeException e) when (e.Message.Contains("profile_mismatch", StringComparison.OrdinalIgnoreCase))
            {
                result = await _bridge.RpcAsync("cron.manage", list, null, 60_000);
            }
            BotControlContracts.EnsureCronSuccess(result, "list");
            Replace(CronJobs, BotDetailParser.ParseCronJobs(result));
            var scoped = result["scoped"]?.GetValue<string>();
            // `scoped` is the only proof that the gateway understood profile scoping. Merely
            // accepting the parameter is not: an older gateway can ignore it and answer the
            // launch-profile store, so an unscoped mutation must remain honestly unscoped.
            _cronMutationProfile = scoped;
            CronNote = scoped == Profile
                ? $"Jobs in {Title}’s cron store."
                : scoped is not null
                    ? $"Jobs in the {scoped} profile’s cron store; the rows do not say that any belong to {Title}."
                    : Profile == "default"
                        ? "Jobs in the default profile’s cron store. Rows do not carry a profile field."
                        : $"The bridge can read only the launch profile’s cron store here; it cannot say which jobs belong to {Title}. Nothing below is known to be theirs, and pause/resume acts on the launch-profile job shown.";
            OnPropertyChanged(nameof(HasCronJobs));
            OnPropertyChanged(nameof(CronHeader));
        }
        catch (Exception e)
        {
            CronNote = $"Cron couldn’t load — {Errors.Friendly(e, _bridge)}";
        }
    }

    private static void Replace<T>(ObservableCollection<T> target, IEnumerable<T> rows)
    {
        target.Clear();
        foreach (var row in rows) target.Add(row);
    }

    /// <summary>Pause/resume acts on the same visible store the rows honestly describe; it does not pretend to be scoped.</summary>
    public async Task ToggleCronAsync(BotCronJob job)
    {
        try
        {
            var mutation = new JsonObject
            {
                ["action"] = job.Paused ? "resume" : "pause",
                ["name"] = job.Id,
            };
            if (_cronMutationProfile is not null) mutation["profile"] = _cronMutationProfile;
            var result = await _bridge.RpcAsync("cron.manage", mutation, null, 60_000);
            BotControlContracts.EnsureCronSuccess(result, job.ActionLabel);
            await LoadCronAsync();
        }
        catch (Exception e)
        {
            CronNote = $"Couldn’t {job.ActionLabel} the job — {Errors.Friendly(e, _bridge)}";
        }
    }

    /// <summary>Refresh the bot's own state. The service never creates a canonical chat merely to measure presence.</summary>
    public async Task RefreshPresenceAsync()
    {
        try
        {
            Presence = await _presence.ReadOneAsync(new BotPresenceTarget(Profile, CanonicalId));
        }
        catch
        {
            Presence = BotPresenceState.Unknown;
        }
    }
}

/// <summary>Navigation payload for the bot detail page; the row lets it ride the sidebar's existing presence refresh.</summary>
public sealed class BotDetailNavigation(string profile, string title, string? canonicalId, SidebarRow? presenceRow = null)
{
    public string Profile { get; } = profile;
    public string Title { get; } = title;
    public string? CanonicalId { get; } = canonicalId;
    public SidebarRow? PresenceRow { get; } = presenceRow;
}
