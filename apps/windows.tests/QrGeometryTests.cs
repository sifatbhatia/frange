using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public class QrGeometryTests
{
    [Fact]
    public void ModulePixelsFitsMatrixPlusQuietZoneInTarget()
    {
        // 25-module matrix, 4-module quiet zone, 200 px target: 200 / 33 = 6
        Assert.Equal(6, QrGeometry.ModulePixels(25, 4, 200));
        Assert.Equal((25 + 8) * 6, QrGeometry.PlatePixels(25, 4, 6));
        Assert.True(QrGeometry.PlatePixels(25, 4, 6) <= 200);
    }

    [Fact]
    public void ModulePixelsNeverDropsBelowOne()
    {
        Assert.Equal(1, QrGeometry.ModulePixels(177, 4, 100));
    }

    [Fact]
    public void DarkRunsMergesHorizontalRuns()
    {
        var runs = QrGeometry.DarkRuns(new[]
        {
            "1110100",
            "1000110",
        });
        Assert.Equal(4, runs.Count);
        Assert.Equal(new QrGeometry.ModuleRect(0, 0, 3), runs[0]);
        Assert.Equal(new QrGeometry.ModuleRect(4, 0, 1), runs[1]);
        Assert.Equal(new QrGeometry.ModuleRect(0, 1, 1), runs[2]);
        Assert.Equal(new QrGeometry.ModuleRect(4, 1, 2), runs[3]);
    }

    [Fact]
    public void DarkRunsOfEmptyMatrixIsEmpty()
    {
        Assert.Equal(0, QrGeometry.DarkRuns(new string[0]).Count);
    }
}
