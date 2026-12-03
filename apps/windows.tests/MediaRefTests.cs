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
    public void FormatBytesLabels()
    {
        Assert.Equal("69 B", MediaRef.FormatBytes(69));
        Assert.Equal("2.0 KB", MediaRef.FormatBytes(2056));
        Assert.Equal("1.5 MB", MediaRef.FormatBytes(1536 * 1024));
        Assert.Equal("", MediaRef.FormatBytes(-1));
    }
}
