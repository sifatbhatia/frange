using System.Text.Json.Nodes;
using Hermes.Models;
using Hermes.Services;
using Xunit;

namespace Frange.Tests;

/// <summary>A history opened with lazyTools marks tool outputs the bridge holds; they load when the entry opens.</summary>
public class LazyToolOutputTests
{
    private static JsonArray Rows(string json) => JsonNode.Parse(json)!.AsArray();

    private static WorkEntry ToolEntry(string json) =>
        HistoryBuilder.Build(Rows(json)).OfType<WorkItem>().SelectMany(w => w.Entries).Single(e => e.IsTool);

    private const string History = """
        [{"role":"user","content":"list files"},
         {"role":"assistant","toolCalls":[{"id":"c9","type":"function","function":{"name":"terminal","arguments":"{\"command\":\"ls\"}"}}]},
         {"role":"tool","toolCallId":"c9","content":"","contentPending":true},
         {"role":"assistant","content":"two files"}]
        """;

    [Fact]
    public void PendingOutputIsMarkedNotFilled()
    {
        var entry = ToolEntry(History);
        Assert.True(entry.Pending);
        Assert.True(string.IsNullOrEmpty(entry.Result));
    }

    [Fact]
    public async Task OpeningThePendingEntryLoadsItsOutput()
    {
        var entry = ToolEntry(History);
        var asked = new List<string>();
        var loaded = new TaskCompletionSource();
        WorkEntry.LoadOutput = id => { asked.Add(id); loaded.TrySetResult(); return Task.FromResult<string?>("a.txt\nb.txt"); };
        try
        {
            entry.DetailsExpanded = true;
            await loaded.Task.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.Equal(["c9"], asked);
            Assert.Equal("a.txt\nb.txt", entry.Result);
            entry.DetailsExpanded = false;
            entry.DetailsExpanded = true;
            Assert.Single(asked);
        }
        finally
        {
            WorkEntry.LoadOutput = null;
        }
    }
}
