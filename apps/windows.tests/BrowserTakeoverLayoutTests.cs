using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public class BrowserTakeoverLayoutTests
{
    [Theory]
    [InlineData(1600, 1000, 1440, 952)] // wide window: width capped, height fills
    [InlineData(1100, 700, 1052, 652)]
    [InlineData(640, 420, 592, 372)]    // small window: the panel still fits inside it
    [InlineData(30, 30, 0, 0)]          // degenerate: never negative
    public void PanelAlwaysFitsInsideTheWindow(double w, double h, double expectedW, double expectedH)
    {
        var (width, height) = BrowserTakeoverLayout.PanelSize(w, h);
        Assert.Equal(expectedW, width);
        Assert.Equal(expectedH, height);
        Assert.True(width <= w && height <= h);
    }

    [Fact]
    public void ClickMapsThroughLetterboxingToPageCoordinates()
    {
        // A 1920x946 frame in a 1000x800 stage scales to 1000x492.7, centred with bars above and below.
        Assert.True(BrowserTakeoverLayout.TryNormalizePoint(500, 400, 1000, 800, 1920, 946, out var nx, out var ny));
        Assert.Equal(0.5, nx, 3);
        Assert.Equal(0.5, ny, 3);

        Assert.True(BrowserTakeoverLayout.TryNormalizePoint(250, 153.65 + 123.2, 1000, 800, 1920, 946, out nx, out ny));
        Assert.Equal(0.25, nx, 3);
        Assert.Equal(0.25, ny, 3);
    }

    [Fact]
    public void ClickOnTheLetterboxIsNotSentToThePage()
    {
        Assert.False(BrowserTakeoverLayout.TryNormalizePoint(500, 20, 1000, 800, 1920, 946, out _, out _));
        Assert.False(BrowserTakeoverLayout.TryNormalizePoint(500, 400, 0, 800, 1920, 946, out _, out _));
    }

    [Fact]
    public void LongPollPathCarriesSequenceAndOnlyRefreshesWhenAsked()
    {
        Assert.Equal("/api/browser/live/s/frame?after=-1&wait=1500",
            BrowserTakeoverLayout.LongPollPath("/api/browser/live/s/frame", -1, refresh: false));
        Assert.Equal("/api/browser/live/s/frame?w=960&after=7&wait=1500&refresh=1",
            BrowserTakeoverLayout.LongPollPath("/api/browser/live/s/frame?w=960", 7, refresh: true));
    }
}
