using Hermes.Models;
using Xunit;

namespace Frange.Tests;

public sealed class ToolAndSmartLinksTests
{
    [Fact]
    public void ImageGenerate_FormatsAspectRatioPromptAndReferences()
    {
        var args = """{"aspect_ratio":"landscape","prompt":"WIDE HORIZONTAL LANDSCAPE comic panel, 3:2 aspect ratio\\nLine two","references":["a.png"]}""";
        var result = """{"image_path":"C:\\Sample Project\\out.png"}""";
        Assert.Equal("Generate image", ToolPresentation.Title("image_generate"));
        var lines = ToolPresentation.Lines("hermes_image_generate", args, result);
        Assert.Equal("Aspect ratio", lines[0].Label);
        Assert.Equal("Landscape", lines[0].Text);
        Assert.Equal("Prompt", lines[1].Label);
        Assert.Contains("Line two", lines[1].FullText);
        Assert.Equal("References", lines[2].Label);
        Assert.Equal("a.png", lines[2].FilePath);
        Assert.Equal("Result", lines[3].Label);
        Assert.Equal(@"C:\Sample Project\out.png", lines[3].FilePath);
    }

    [Fact]
    public void SmartLinks_ParsesFilesAndUrlsAndRejectsRatiosAndTimestamps()
    {
        var text = """See src/App.tsx:1526:8 and ChatModel.swift#L821-L874 and "C:\Program Files\App\note.md" and https://example.com/a. Ratio 3:2 at 17:12:13.""";
        var segs = SmartLinks.Parse(text);
        var files = segs.Where(s => s.Kind == "file").ToList();
        var urls = segs.Where(s => s.Kind == "url").ToList();
        Assert.Equal(3, files.Count);
        Assert.Equal("src/App.tsx", files[0].Path);
        Assert.Equal(1526, files[0].Line);
        Assert.Equal(8, files[0].Column);
        Assert.Equal("ChatModel.swift", files[1].Path);
        Assert.Equal(821, files[1].Line);
        Assert.Equal(874, files[1].EndLine);
        Assert.Equal(@"C:\Program Files\App\note.md", files[2].Path);
        Assert.Single(urls);
        Assert.Equal("https://example.com/a", urls[0].Url);
        Assert.Equal(text, string.Concat(segs.Select(s => s.Text)));
    }
    [Theory]
    [InlineData("See \"C:\\\\My Project Notes\\\\scene script.ts\":2.", @"C:\\My Project Notes\\scene script.ts", 2, null, null)]
    [InlineData("See C:\\\\My Project Notes\\\\scene script.ts:2:4.", @"C:\\My Project Notes\\scene script.ts", 2, null, 4)]
    [InlineData("See \"資料/ラフ 原稿.ts\"#L821-L874,", "資料/ラフ 原稿.ts", 821, 874, null)]
    [InlineData("See src/資料.ts:5:3)", "src/資料.ts", 5, null, 3)]
    [InlineData("See file:///C:/My%20Project/scene.ts#L2-L4.", "file:///C:/My%20Project/scene.ts", 2, 4, null)]
    public void SmartLinks_PreservesPathLabelAndPosition(string text, string path, int line, int? endLine, int? column)
    {
        var segments = SmartLinks.Parse(text);
        var file = Assert.Single(segments, segment => segment.Kind == "file");
        Assert.Equal(path, file.Path);
        Assert.Equal((line, endLine, column), (file.Line, file.EndLine, file.Column));
        Assert.Equal(text, string.Concat(segments.Select(segment => segment.Text)));
    }

    [Fact]
    public void SmartLinks_HandlesOverflowAndAvoidsUnrelatedText()
    {
        Assert.DoesNotContain(SmartLinks.Parse("""{"ratio":"3:2","time":"17:12:13","version":"v2.0","name":"example.com"}"""),
            segment => segment.Kind == "file");
        var segments = SmartLinks.Parse("src/scène.ts:999999999999999999999");
        Assert.Null(Assert.Single(segments).Line);
    }

    [Fact]
    public void ImageToolRowsKeepFullPromptAndProtectRawDetails()
    {
        var prompt = "WIDE HORIZONTAL LANDSCAPE comic panel, 3:2 aspect ratio\n\n" + new string('界', 350);
        var entry = new WorkEntry { IsTool = true, CallId = "image-1", Name = "image_generate", DetailsExpanded = true };
        entry.Text = """{"aspect_ratio":"landscape","prompt":""";
        Assert.Equal("Landscape", Assert.Single(entry.Lines).Text);
        Assert.Equal("Running", entry.ToolStatus);
        entry.Text = System.Text.Json.JsonSerializer.Serialize(new { aspect_ratio = "landscape", prompt,
            data = new { api_key = "synthetic-redaction-fixture" } });
        Assert.Equal(prompt, entry.Lines.Single(line => line.IsPrompt).FullText);
        Assert.DoesNotContain("synthetic-redaction-fixture", entry.RawArguments);
        entry.Result = """{"success":false}""";
        entry.Done = true;
        Assert.Equal("Failed", entry.ToolStatus);
    }
}
