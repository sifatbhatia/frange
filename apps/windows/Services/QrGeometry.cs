namespace Hermes.Services;

/// <summary>
/// Pure geometry for drawing a QR matrix crisp: integer-pixel modules with a quiet zone.
/// </summary>
public static class QrGeometry
{
    public readonly record struct ModuleRect(int X, int Y, int Width);

    /// <summary>The pixel size of one module so the matrix (plus quiet zone) fits inside <paramref name="targetPixels"/>; at least 1.</summary>
    public static int ModulePixels(int moduleCount, int quietZone, int targetPixels)
    {
        if (moduleCount <= 0) return 1;
        return Math.Max(1, targetPixels / (moduleCount + quietZone * 2));
    }

    /// <summary>Total side length in pixels: quiet zone + matrix + quiet zone at the chosen module size.</summary>
    public static int PlatePixels(int moduleCount, int quietZone, int modulePixels) =>
        (moduleCount + quietZone * 2) * modulePixels;

    /// <summary>
    /// Dark modules as horizontal runs (x, y, width in module units, no quiet zone offset),
    /// so the UI draws one rectangle per run instead of one per module.
    /// </summary>
    public static IReadOnlyList<ModuleRect> DarkRuns(IReadOnlyList<string> matrix)
    {
        var runs = new List<ModuleRect>();
        for (var y = 0; y < matrix.Count; y++)
        {
            var row = matrix[y];
            var x = 0;
            while (x < row.Length)
            {
                if (row[x] != '1') { x++; continue; }
                var start = x;
                while (x < row.Length && row[x] == '1') x++;
                runs.Add(new ModuleRect(start, y, x - start));
            }
        }
        return runs;
    }
}
