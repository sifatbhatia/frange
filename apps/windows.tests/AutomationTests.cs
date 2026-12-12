using System.Text.Json.Nodes;
using Hermes.Models;
using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public sealed class AutomationTests
{
    [Fact]
    public void ParsesUnifiedSnapshotAndFiltersGroupsHonestly()
    {
        var json = JsonNode.Parse("""
        {
          "items": [
            {
              "kind": "cron",
              "id": "cron:b16005d960a5",
              "jobId": "b16005d960a5",
              "title": "journal-neon-pulse",
              "group": "paused",
              "needsAttention": true,
              "enabled": false,
              "state": "paused",
              "schedule": "0 6 * * *",
              "deliver": "local",
              "lastError": "timeout",
              "promptPreview": "You are Lumiere...",
              "skills": ["lumiere-journal-editorial"],
              "continuity": true,
              "scopedProfile": null
            },
            {
              "kind": "kanban",
              "id": "kanban:thorns-and-theory:t_1",
              "boardSlug": "thorns-and-theory",
              "boardName": "Thorns & Theory Site",
              "taskId": "t_1",
              "title": "Copy draft",
              "group": "scheduled",
              "needsAttention": false,
              "status": "scheduled",
              "assignee": "copywriter",
              "priority": 1,
              "consecutiveFailures": 0,
              "parentIds": ["t_0"],
              "childIds": []
            }
          ],
          "sources": {
            "cron": { "available": true, "mode": "gateway", "scoped": null, "gatewayRunning": true, "error": null },
            "kanban": { "available": true, "mode": "local-readonly", "error": null }
          },
          "boards": [
            { "slug": "default", "name": "Default", "description": "", "archived": false, "taskCount": 0, "archivedCount": 0, "error": null },
            { "slug": "thorns-and-theory", "name": "Thorns & Theory Site", "description": "", "archived": false, "taskCount": 1, "archivedCount": 3, "error": null }
          ]
        }
        """);

        var snapshot = AutomationParser.ParseSnapshot(json);
        Assert.Equal(2, snapshot.Items.Count);
        Assert.Equal(2, snapshot.Boards.Count);

        var cron = snapshot.Items[0];
        Assert.True(cron.IsCron);
        Assert.Equal("Resume", cron.ToggleLabel);
        Assert.Equal("CRON", cron.SourceBadge);

        var kanban = snapshot.Items[1];
        Assert.True(kanban.IsKanban);
        Assert.Contains("queued (no timer)", kanban.Subtitle);
        Assert.Contains("@copywriter", kanban.Subtitle);

        // Errored paused cron job surfaces in both paused and needs_you
        Assert.Single(AutomationParser.FilterByGroup(snapshot.Items, "paused"));
        Assert.Single(AutomationParser.FilterByGroup(snapshot.Items, "needs_you"));
        Assert.Single(AutomationParser.FilterByGroup(snapshot.Items, "scheduled"));

        var summary = AutomationParser.BuildSourceSummary(snapshot);
        Assert.Contains("Cron: launch-profile store", summary);
        Assert.Contains("Kanban (local read-only): 2 board(s), 3 archived", summary);
    }

    [Fact]
    public void SourceSummaryReportsPartialFailuresWithoutHidingThem()
    {
        var json = JsonNode.Parse("""
        {
          "items": [],
          "sources": {
            "cron": { "available": false, "mode": "gateway", "scoped": null, "error": "gateway offline" },
            "kanban": { "available": true, "mode": "local-readonly", "error": null }
          },
          "boards": [
            { "slug": "broken", "name": "Broken", "description": "", "archived": false, "taskCount": 0, "archivedCount": 0, "error": "database is locked" }
          ]
        }
        """);

        var snapshot = AutomationParser.ParseSnapshot(json);
        var summary = AutomationParser.BuildSourceSummary(snapshot);
        Assert.Contains("Cron unavailable (gateway offline)", summary);
        Assert.Contains("1 unreadable", summary);
    }

    [Fact]
    public void ParsesKanbanTaskDetailAndRuns()
    {
        var json = JsonNode.Parse("""
        {
          "kind": "kanban",
          "id": "kanban:default:t_42",
          "boardSlug": "default",
          "boardName": "Default",
          "taskId": "t_42",
          "title": "Build page",
          "group": "review",
          "needsAttention": true,
          "status": "review",
          "assignee": "builder",
          "priority": 2,
          "parentIds": [],
          "childIds": [],
          "body": "Full spec body",
          "result": "PR ready",
          "createdBy": "user",
          "workspaceKind": "dir",
          "skills": ["frontend"],
          "runs": [
            { "id": 7, "profile": "builder", "status": "done", "outcome": "completed", "startedAt": 1700000000, "endedAt": 1700000100, "summary": "Built cleanly", "error": null }
          ]
        }
        """);

        var detail = AutomationParser.ParseKanbanTaskDetail(json);
        Assert.NotNull(detail);
        Assert.Equal("Full spec body", detail!.Body);
        Assert.Equal("PR ready", detail.Result);
        Assert.Single(detail.Runs);
        Assert.Equal("Run #7 · builder · done", detail.Runs[0].Header);
        Assert.Equal("Built cleanly", detail.Runs[0].Detail);
    }

    [Fact]
    public void CronMutationUsesCanonicalJobIdAndProfile()
    {
        var item = new AutomationItem(
            Kind: "cron", Id: "cron:j1", Title: "Pulse", Group: "paused", NeedsAttention: false,
            JobId: " j1 ", Enabled: false, State: "paused", Schedule: null, Repeat: null, Deliver: null,
            NextRunAt: null, LastRunAt: null, LastStatus: null, LastError: null, PromptPreview: null,
            Skills: [], Continuity: false, ScopedProfile: " ops ", BoardSlug: null, BoardName: null,
            TaskId: null, KanbanStatus: null, Assignee: null, Priority: 0, ConsecutiveFailures: 0,
            LastFailureError: null, BlockKind: null, ParentIds: [], ChildIds: [], SessionId: null);

        var body = CronContract.Mutation(item, "remove");
        Assert.Equal("remove", body["action"]!.GetValue<string>());
        Assert.Equal("j1", body["job_id"]!.GetValue<string>());
        Assert.Equal("ops", body["profile"]!.GetValue<string>());
        Assert.Null(body["name"]);
        Assert.Throws<InvalidOperationException>(() => CronContract.Mutation(item with { JobId = null }, "remove"));

        var create = CronContract.Create(" morning ", " 0 9 * * * ", " Say hello ", " local ");
        Assert.Equal("add", create["action"]!.GetValue<string>());
        Assert.Equal("morning", create["name"]!.GetValue<string>());
        Assert.Equal("0 9 * * *", create["schedule"]!.GetValue<string>());
        Assert.Equal("Say hello", create["prompt"]!.GetValue<string>());
        Assert.Equal("local", create["deliver"]!.GetValue<string>());
        Assert.Throws<ArgumentException>(() => CronContract.Create(null, " ", "prompt", null));
    }

    [Fact]
    public void NativeCronRowsRecoverJobIdWithoutUsingDisplayName()
    {
        var json = JsonNode.Parse("""
        {
          "items": [
            { "kind": "cron", "id": "cron:j_native", "title": "Pulse", "raw": { "id": "j_native" } },
            { "kind": "cron", "id": "cron:j_alias", "title": "Alias", "job_id": "j_alias" }
          ],
          "sources": { "cron": { "available": true }, "kanban": { "available": false } },
          "boards": []
        }
        """);
        var items = AutomationParser.ParseSnapshot(json).Items;
        Assert.Equal("j_native", items[0].JobId);
        Assert.Equal("j_alias", items[1].JobId);
    }
}
