using Hermes.Services;
using Xunit;

namespace Frange.Tests;

/// Port of the Android MediaRefTest suite — same cases.
public class MediaRefTests
{
    private const string Url = "frange-media:abcDEF123_-xyz7890qrst?n=chart.png&t=image%2Fpng&s=2056";

    [Fact]
    public void ParsesIdNameMimeSize()
    {
        var r = MediaRef.Parse(Url);
        Assert.NotNull(r);
        Assert.Equal("abcDEF123_-xyz7890qrst", r!.Id);
        Assert.Equal("chart.png", r.Name);
        Assert.Equal("image/png", r.Mime);
        Assert.Equal(2056, r.Size);
        Assert.True(r.IsImage);
        Assert.False(r.IsAudio);
    }

    [Fact]
    public void DecodesPercentInParams()
    {
        var r = MediaRef.Parse("frange-media:id42?n=my%20report.pdf&t=application%2Fpdf&s=69")!;
        Assert.Equal("my report.pdf", r.Name);
        Assert.Equal("application/pdf", r.Mime);
        Assert.False(r.IsImage);
    }

    [Fact]
    public void RejectsOtherSchemesAndEmptyId()
    {
        Assert.Null(MediaRef.Parse("https://x/y.png"));
        Assert.Null(MediaRef.Parse("frange-media:?n=x"));
        Assert.Null(MediaRef.Parse("frange-media:"));
    }

    [Fact]
    public void MissingParamsDefault()
    {
        var r = MediaRef.Parse("frange-media:onlyid")!;
        Assert.Equal("onlyid", r.Name);
        Assert.Equal("application/octet-stream", r.Mime);
        Assert.Equal(-1, r.Size);
    }

    [Fact]
    public void InfersMimeFromNameWhenTypeMissing()
    {
        Assert.Equal("image/png", MediaRef.Parse("frange-media:x9?n=chart.png")!.Mime);
        Assert.Equal("image/jpeg", MediaRef.Parse("frange-media:x9?n=photo.JPG")!.Mime);
        Assert.Equal("image/heic", MediaRef.Parse("frange-media:x9?n=IMG_1042.HEIC")!.Mime);
        Assert.Equal("image/avif", MediaRef.Parse("frange-media:x9?n=shot.avif")!.Mime);
        Assert.Equal("audio/mpeg", MediaRef.Parse("frange-media:x9?n=voice%20note.mp3")!.Mime);
        Assert.Equal("audio/flac", MediaRef.Parse("frange-media:x9?n=album.flac")!.Mime);
        Assert.Equal("video/mp4", MediaRef.Parse("frange-media:x9?n=clip.mp4")!.Mime);
        Assert.Equal("video/quicktime", MediaRef.Parse("frange-media:x9?n=clip.mov")!.Mime);
        Assert.Equal("application/pdf", MediaRef.Parse("frange-media:x9?n=report.pdf")!.Mime);
    }

    [Fact]
    public void InfersMimeWhenTypeIsOctetStream()
    {
        var r = MediaRef.Parse("frange-media:x9?n=scan.webp&t=application%2Foctet-stream")!;
        Assert.Equal("image/webp", r.Mime);
        Assert.True(r.IsImage);
    }

    [Fact]
    public void ExplicitTypeWinsOverExtension()
    {
        // A real declared type is never second-guessed.
        Assert.Equal("text/plain", MediaRef.Parse("frange-media:x9?n=notes.md&t=text%2Fplain")!.Mime);
        Assert.Equal("image/png", MediaRef.Parse("frange-media:x9?n=chart.png&t=image%2Fpng")!.Mime);
    }

    [Fact]
    public void NoInferenceWithoutExtension()
    {
        Assert.Equal("application/octet-stream", MediaRef.Parse("frange-media:abc123")!.Mime);
        Assert.Equal("application/octet-stream", MediaRef.Parse("frange-media:x9?n=README")!.Mime);
        Assert.Equal("application/octet-stream", MediaRef.Parse("frange-media:x9?n=data.bin")!.Mime);
    }

    [Fact]
    public void TagLineInfersFromLabelForBareRefs()
    {
        // Historical messages carry bare `frange-media:<id>`: the label is the only filename.
        var tag = MediaRef.TagLine("![chart.png](frange-media:abc123)");
        Assert.NotNull(tag);
        Assert.Equal("chart.png", tag!.Value.Label);
        Assert.Equal("chart.png", tag.Value.Ref.Name);
        Assert.Equal("image/png", tag.Value.Ref.Mime);
        Assert.True(tag.Value.Embed);

        var link = MediaRef.TagLine("[report.pdf](frange-media:deadbeef99)");
        Assert.NotNull(link);
        Assert.Equal("application/pdf", link!.Value.Ref.Mime);
        Assert.Equal("report.pdf", link.Value.Ref.Name);
        Assert.False(link.Value.Embed);
    }

    [Fact]
    public void TagLineKeepsParamsOverLabel()
    {
        var tag = MediaRef.TagLine($"![anything.png]({Url})");
        Assert.NotNull(tag);
        Assert.Equal("chart.png", tag!.Value.Ref.Name);
        Assert.Equal("image/png", tag.Value.Ref.Mime);
    }

    [Fact]
    public void TagLineRejectsMixedText()
    {
        Assert.Null(MediaRef.TagLine($"see ![x]({Url}) here"));
        Assert.Null(MediaRef.TagLine("plain text"));
        Assert.Null(MediaRef.TagLine("[x](https://example.com)"));
    }

    [Fact]
    public void FormatBytesLabels()
    {
        Assert.Equal("69 B", MediaRef.FormatBytes(69));
        Assert.Equal("2.0 KB", MediaRef.FormatBytes(2056));
        Assert.Equal("1.5 MB", MediaRef.FormatBytes(1536 * 1024));
        Assert.Equal("", MediaRef.FormatBytes(-1));
    }
}
