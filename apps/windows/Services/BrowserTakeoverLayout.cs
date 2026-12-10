namespace Hermes.Services;

/// <summary>Pure sizing and coordinate maths for the live browser takeover view (no UI types).</summary>
public static class BrowserTakeoverLayout
{
    public const double Margin = 24;
    public const double MaxWidth = 1440;

    /// <summary>Panel size for a window: inset by the margin on every side, capped in width.</summary>
    public static (double Width, double Height) PanelSize(double windowWidth, double windowHeight) =>
        (Math.Max(0, Math.Min(windowWidth - 2 * Margin, MaxWidth)),
         Math.Max(0, windowHeight - 2 * Margin));

    /// <summary>
    /// Maps a point in the viewport to normalized page coordinates, accounting for the letterboxing
    /// of a uniformly scaled frame. False when the point is on the letterbox, not the page.
    /// </summary>
    public static bool TryNormalizePoint(
        double x, double y, double stageWidth, double stageHeight, double frameWidth, double frameHeight,
        out double nx, out double ny)
    {
        nx = 0.5; ny = 0.5;
        if (stageWidth <= 0 || stageHeight <= 0 || frameWidth <= 0 || frameHeight <= 0) return false;
        var scale = Math.Min(stageWidth / frameWidth, stageHeight / frameHeight);
        var rw = frameWidth * scale;
        var rh = frameHeight * scale;
        var ox = (stageWidth - rw) / 2.0;
        var oy = (stageHeight - rh) / 2.0;
        if (x < ox || x > ox + rw || y < oy || y > oy + rh) return false;
        nx = Math.Clamp((x - ox) / rw, 0.0, 1.0);
        ny = Math.Clamp((y - oy) / rh, 0.0, 1.0);
        return true;
    }

    /// <summary>
    /// The frame URL as a long-poll: Hermes holds the request until a frame newer than
    /// <paramref name="seq"/> exists. <paramref name="refresh"/> also asks an idle browser for a
    /// fresh capture (the takeover view; a running step is sampled already).
    /// </summary>
    public static string LongPollPath(string frameUrl, long seq, bool refresh)
    {
        var sep = frameUrl.Contains('?') ? '&' : '?';
        var path = $"{frameUrl}{sep}after={seq}&wait=1500";
        return refresh ? path + "&refresh=1" : path;
    }
}
