using Hermes.Models;
using Xunit;

namespace Frange.Tests;

public sealed class ToolAndSmartLinksTests
{
    [Fact]
    public void ImageGenerate_FormatsAspectRatioPromptAndReferences()
    {
        var args = """{"aspect_ratio":"landscape","prompt":"WIDE HORIZONTAL LANDSCAPE comic panel, 3:2 aspect ratio\\nLine two","references":["a.png"]}""";
        var result = """{"image_path":"C:\\Users\\sifat\\out.png"}""";
        Assert.Equal("Generate image", ToolPresentation.Title("image_generate"));
        var lines = ToolPresentation.Lines("hermes_image_generate", args, result);
        Assert.Equal("Aspect ratio", lines[0].Label);
        Assert.Equal("Landscape", lines[0].Text);
        Assert.Equal("Prompt", lines[1].Label);
        Assert.Contains("Line two", lines[1].FullText);
        Assert.Equal("References", lines[2].Label);
        Assert.Equal("1 image", lines[2].Text);
        Assert.Equal("Result", lines[3].Label);
        Assert.Equal(@"C:\Users\sifat\out.png", lines[3].FilePath);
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
}
