using Hermes.Models;
using Xunit;

namespace Frange.Tests;

public class ToolPresentationTests
{
    [Fact]
    public void VisionUpdatesFromPartialInputToCompleteMarkdownWithoutClippingTheSource()
    {
        const string path = "C:/My Project/.qa/try-b.jpg";
        var question = "Compare the cats\n" + new string('x', 350);
        var analysis = "## Image overview\n\nCafé " + new string('y', 600);
        var entry = new WorkEntry { IsTool = true, Name = "hermes_vision_analyze", DetailsExpanded = true };
        entry.Text = "{\"image_url\":\"" + path + "\",\"question\":\"Com";
        Assert.Equal(path, Assert.Single(entry.Lines).FilePath);
        entry.Text = System.Text.Json.JsonSerializer.Serialize(new { image_url = path, question });
        entry.Result = System.Text.Json.JsonSerializer.Serialize(new { success = true, analysis });
        entry.Done = true;
        Assert.Equal("Done", entry.ToolStatus);
        Assert.Equal("try-b.jpg", entry.Lines[0].Text);
        Assert.Equal(question, entry.Lines[1].FullText);
        Assert.Equal("markdown", entry.Lines[2].Kind);
        Assert.Equal(analysis, entry.Lines[2].FullText);
        entry.DetailsExpanded = false;
        entry.DetailsExpanded = true;
        Assert.Equal(analysis, entry.Lines[2].FullText);
    }

    [Fact]
    public void GenericStructuredResultsKeepLongContentAndRedactNestedSecrets()
    {
        var note = new string('a', 500);
        var result = System.Text.Json.JsonSerializer.Serialize(new { note, nested = new { token = "secret-value" } });
        var lines = ToolPresentation.Lines("other", "{}", result);
        Assert.Contains(lines, row => row.FullText == note);
        Assert.DoesNotContain(lines, row => (row.Text + row.FullText).Contains("secret-value"));
    }

    [Fact]
    public void StreamedArgumentsGiveWayToReturnedTasksWithoutChangingTheWireText()
    {
        var entry = new WorkEntry { IsTool = true, Name = "hermes_todo_list", Text = """{"todos":[{"content":"Check rail","status":"pending"}]}""" };
        Assert.Empty(entry.Lines);
        entry.DetailsExpanded = true;
        Assert.Equal(new ToolLine("Check rail", "Pending"), Assert.Single(entry.Lines));
        const string output = """{"todos":[{"content":"Check rail","status":"completed"}]}""";
        entry.Result = output;
        Assert.Equal(new ToolLine("Check rail", "Done"), Assert.Single(entry.Lines));
        entry.ShowAllDetails = true;
        entry.DetailsExpanded = false;
        Assert.False(entry.ShowAllDetails);
        Assert.Equal(output, entry.Result);
    }

    [Fact]
    public void ReadsSearchSourcesAndSkillExcerptsAsText()
    {
        var search = ToolPresentation.Lines("web_search", """{"query":"maps"}""",
            """{"data":{"web":[{"title":"Field notes","url":"https://example.org/tracks","description":"# One\n## Two"}]}}""");
        Assert.Equal("maps", search[0].Text);
        Assert.Equal("Field notes", search[1].Text);
        Assert.Contains("example.org", search[1].Detail);
        Assert.Contains("One Two", search[1].Detail);
        var skill = ToolPresentation.Lines("skill_view", """{"name":"atlas","file_path":"a.md"}""", """{"content":"# Walk\n\nNorth"}""");
        Assert.Equal(new ToolLine("atlas", "a.md"), skill[0]);
        Assert.Equal("Walk North", skill[1].Text);
    }

    [Fact]
    public void PartialOrFailedOutputNeverPretendsARequestedChangeSucceeded()
    {
        const string args = """{"todos":[{"content":"Test","status":"completed"}]}""";
        Assert.Equal("Busy", Assert.Single(ToolPresentation.Lines("todo_list", args, """{"success":false,"error":"Busy"}""")).Text);
        Assert.Equal("{\"unfinished", ToolPresentation.Lines("web_search", "{", "{\"unfinished")[^1].Text);
        Assert.Equal("a\nb", ToolPresentation.Lines("terminal", "{}", "a\nb")[0].Text);
    }
}
