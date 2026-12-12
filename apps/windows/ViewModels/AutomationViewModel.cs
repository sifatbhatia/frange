using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using Hermes.Models;
using Hermes.Services;

namespace Hermes.ViewModels;

public sealed partial class AutomationViewModel : ObservableObject
{
    private readonly BridgeClient _bridge;
    private readonly AutomationService _service;
    private IReadOnlyList<AutomationItem> _allItems = [];
    private int _loadVersion;
    private int _detailVersion;

    public ObservableCollection<AutomationItem> Items { get; } = [];
    public ObservableCollection<KanbanTaskRunSummary> SelectedRuns { get; } = [];

    [ObservableProperty] private bool _isLoading;
    [ObservableProperty] private bool _isBusy;
    [ObservableProperty] private string _selectedGroup = "all";
    [ObservableProperty] private bool _includeArchived;
    [ObservableProperty] private string _sourceSummary = "Loading automation sources…";
    [ObservableProperty] private string? _error;
    [ObservableProperty] private AutomationItem? _selectedItem;
    [ObservableProperty] private KanbanTaskDetail? _selectedKanbanDetail;
    [ObservableProperty] private bool _isLoadingDetail;
    [ObservableProperty] private string? _detailError;

    public bool HasError => !string.IsNullOrWhiteSpace(Error);
    public bool HasDetailError => !string.IsNullOrWhiteSpace(DetailError);
    public bool HasSelection => SelectedItem is not null;
    public bool SelectedIsCron => SelectedItem?.IsCron == true;
    public bool SelectedIsKanban => SelectedItem?.IsKanban == true;
    public bool IsEmpty => !IsLoading && Items.Count == 0;
    public bool HasRuns => SelectedRuns.Count > 0;

    public string DetailTitle => SelectedItem?.Title ?? "";
    public string DetailMeta => SelectedItem is null ? "" : $"{SelectedItem.SourceBadge}  ·  {SelectedItem.StatusBadge}";

    public string DetailBody
    {
        get
        {
            if (SelectedItem is null) return "";
            if (SelectedItem.IsCron)
            {
                var lines = new List<string>();
                if (!string.IsNullOrWhiteSpace(SelectedItem.Schedule)) lines.Add($"Schedule: {SelectedItem.Schedule}");
                if (!string.IsNullOrWhiteSpace(SelectedItem.Repeat)) lines.Add($"Repeat: {SelectedItem.Repeat}");
                if (!string.IsNullOrWhiteSpace(SelectedItem.Deliver)) lines.Add($"Deliver: {SelectedItem.Deliver}");
                if (!string.IsNullOrWhiteSpace(SelectedItem.NextRunAt)) lines.Add($"Next run: {SelectedItem.NextRunAt}");
                if (!string.IsNullOrWhiteSpace(SelectedItem.LastRunAt)) lines.Add($"Last run: {SelectedItem.LastRunAt} ({SelectedItem.LastStatus ?? "unknown"})");
                if (!string.IsNullOrWhiteSpace(SelectedItem.LastError)) lines.Add($"Last error: {SelectedItem.LastError}");
                lines.Add(string.IsNullOrWhiteSpace(SelectedItem.ScopedProfile)
                    ? "Store: launch-profile cron store"
                    : $"Store: profile {SelectedItem.ScopedProfile}");
                if (!string.IsNullOrWhiteSpace(SelectedItem.PromptPreview))
                {
                    lines.Add("");
                    lines.Add("Prompt preview (read-only — full prompt is not exposed by cron.manage list):");
                    lines.Add(SelectedItem.PromptPreview);
                }
                return string.Join("\n", lines);
            }
            if (SelectedKanbanDetail is { } d)
            {
                var lines = new List<string>
                {
                    $"Board: {d.Base.BoardName} ({d.Base.BoardSlug})",
                    $"Status: {d.Base.KanbanStatus ?? "todo"}" + (string.Equals(d.Base.KanbanStatus, "scheduled", StringComparison.OrdinalIgnoreCase) ? " — kanban queue state (not a cron timer)" : ""),
                };
                if (!string.IsNullOrWhiteSpace(d.Base.Assignee)) lines.Add($"Assignee: @{d.Base.Assignee}");
                if (d.Base.ParentIds.Count > 0) lines.Add($"Parents: {string.Join(", ", d.Base.ParentIds)}");
                if (d.Base.ChildIds.Count > 0) lines.Add($"Children: {string.Join(", ", d.Base.ChildIds)}");
                if (!string.IsNullOrWhiteSpace(d.Base.LastFailureError)) lines.Add($"Last failure: {d.Base.LastFailureError}");
                if (!string.IsNullOrWhiteSpace(d.Body))
                {
                    lines.Add("");
                    lines.Add(d.Body);
                }
                if (!string.IsNullOrWhiteSpace(d.Result))
                {
                    lines.Add("");
                    lines.Add("Result:");
                    lines.Add(d.Result);
                }
                return string.Join("\n", lines);
            }
            return IsLoadingDetail ? "Loading task detail…" : SelectedItem.Subtitle;
        }
    }

    public string DetailFooterNote => SelectedItem is null
        ? ""
        : SelectedItem.IsCron
            ? "Cron actions: pause, resume, remove. Edit, duplicate, and manual run require gateway support."
            : "Local read-only kanban view. Task mutations require a canonical gateway kanban RPC facade.";

    public AutomationViewModel(BridgeClient bridge)
    {
        _bridge = bridge;
        _service = new AutomationService(bridge);
    }

    partial void OnErrorChanged(string? value) => OnPropertyChanged(nameof(HasError));
    partial void OnDetailErrorChanged(string? value) => OnPropertyChanged(nameof(HasDetailError));
    partial void OnIsLoadingChanged(bool value) => OnPropertyChanged(nameof(IsEmpty));
    partial void OnIsBusyChanged(bool value) => OnPropertyChanged(nameof(IsEmpty));

    partial void OnSelectedItemChanged(AutomationItem? value)
    {
        SelectedKanbanDetail = null;
        DetailError = null;
        SelectedRuns.Clear();
        NotifyDetailChanged();
        if (value is { IsKanban: true, BoardSlug: not null, TaskId: not null })
            _ = LoadKanbanDetailAsync(value.BoardSlug, value.TaskId, ++_detailVersion);
        else
            _detailVersion++;
    }

    partial void OnSelectedKanbanDetailChanged(KanbanTaskDetail? value)
    {
        SelectedRuns.Clear();
        if (value is not null)
        {
            foreach (var r in value.Runs) SelectedRuns.Add(r);
        }
        NotifyDetailChanged();
    }

    partial void OnIsLoadingDetailChanged(bool value) => OnPropertyChanged(nameof(DetailBody));

    public void SetGroup(string group)
    {
        SelectedGroup = group;
        ApplyFilter();
    }

    public async Task SetIncludeArchivedAsync(bool include)
    {
        if (IncludeArchived == include) return;
        IncludeArchived = include;
        await LoadAsync();
    }

    public async Task LoadAsync()
    {
        var version = ++_loadVersion;
        var includeArchived = IncludeArchived;
        IsLoading = true;
        Error = null;
        try
        {
            var selectedId = SelectedItem?.Id;
            var snapshot = await _service.ListAsync(includeArchived);
            if (version != _loadVersion) return;
            _allItems = snapshot.Items;
            SourceSummary = AutomationParser.BuildSourceSummary(snapshot);
            ApplyFilter(selectedId);
        }
        catch (Exception ex)
        {
            if (version != _loadVersion) return;
            Error = $"Couldn’t load automation — {Errors.Friendly(ex, _bridge)}";
        }
        finally
        {
            if (version == _loadVersion)
            {
                IsLoading = false;
                OnPropertyChanged(nameof(IsEmpty));
            }
        }
    }

    public async Task CreateCronAsync(string? name, string schedule, string prompt, string? deliver)
    {
        if (IsBusy) return;
        IsBusy = true;
        Error = null;
        try
        {
            await _service.CreateCronAsync(name, schedule, prompt, deliver);
            await LoadAsync();
        }
        catch (Exception ex)
        {
            Error = $"Couldn’t create scheduled job — {Errors.Friendly(ex, _bridge)}";
        }
        finally
        {
            IsBusy = false;
        }
    }

    public async Task ToggleCronAsync(AutomationItem item)
    {
        if (IsBusy) return;
        IsBusy = true;
        Error = null;
        try
        {
            await _service.ToggleCronAsync(item);
            await LoadAsync();
        }
        catch (Exception ex)
        {
            Error = $"Couldn’t update scheduled job — {Errors.Friendly(ex, _bridge)}";
        }
        finally
        {
            IsBusy = false;
        }
    }

    public async Task RemoveCronAsync(AutomationItem item)
    {
        if (IsBusy) return;
        IsBusy = true;
        Error = null;
        try
        {
            await _service.RemoveCronAsync(item);
            if (SelectedItem?.Id == item.Id) SelectedItem = null;
            await LoadAsync();
        }
        catch (Exception ex)
        {
            Error = $"Couldn’t remove scheduled job — {Errors.Friendly(ex, _bridge)}";
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task LoadKanbanDetailAsync(string boardSlug, string taskId, int version)
    {
        IsLoadingDetail = true;
        DetailError = null;
        try
        {
            var detail = await _service.GetKanbanTaskDetailAsync(boardSlug, taskId);
            if (version != _detailVersion || SelectedItem?.BoardSlug != boardSlug || SelectedItem?.TaskId != taskId) return;
            SelectedKanbanDetail = detail;
        }
        catch (Exception ex)
        {
            if (version != _detailVersion || SelectedItem?.BoardSlug != boardSlug || SelectedItem?.TaskId != taskId) return;
            DetailError = $"Couldn’t load task details — {Errors.Friendly(ex, _bridge)}";
        }
        finally
        {
            if (version == _detailVersion) IsLoadingDetail = false;
        }
    }

    private void ApplyFilter(string? preserveSelectedId = null)
    {
        var filtered = AutomationParser.FilterByGroup(_allItems, SelectedGroup);
        Items.Clear();
        foreach (var item in filtered) Items.Add(item);
        if (preserveSelectedId is not null)
            SelectedItem = Items.FirstOrDefault(i => i.Id == preserveSelectedId);
        else if (SelectedItem is not null && !Items.Any(i => i.Id == SelectedItem.Id))
            SelectedItem = null;
        OnPropertyChanged(nameof(IsEmpty));
    }

    private void NotifyDetailChanged()
    {
        OnPropertyChanged(nameof(HasSelection));
        OnPropertyChanged(nameof(SelectedIsCron));
        OnPropertyChanged(nameof(SelectedIsKanban));
        OnPropertyChanged(nameof(HasRuns));
        OnPropertyChanged(nameof(DetailTitle));
        OnPropertyChanged(nameof(DetailMeta));
        OnPropertyChanged(nameof(DetailBody));
        OnPropertyChanged(nameof(DetailFooterNote));
    }
}
