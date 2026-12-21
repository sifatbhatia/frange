using Hermes.Models;
using Xunit;

namespace Frange.Tests;

public class ToolPresentationTests
{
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
