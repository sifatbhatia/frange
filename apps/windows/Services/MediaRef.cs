namespace Hermes.Services;

/// <summary>
/// A <c>frange-media:&lt;id&gt;?n=&lt;name&gt;&amp;t=&lt;mime&gt;&amp;s=&lt;bytes&gt;</c> link —
/// what the bridge emits in place of a deliverable <c>MEDIA:&lt;path&gt;</c> tag.
/// Pure value type, no WinUI: parse + labels are unit-testable.
/// </summary>
public sealed record MediaRef(string Id, string Name, string Mime, long Size)
{
    public bool IsImage => Mime.StartsWith("image/", StringComparison.Ordinal);
    public bool IsAudio => Mime.StartsWith("audio/", StringComparison.Ordinal);
    public string SizeLabel => FormatBytes(Size);

    public static string FormatBytes(long bytes) => bytes switch
    {
        < 0 => "",
        < 1024 => $"{bytes} B",
        < 1024 * 1024 => $"{bytes / 1024.0:F1} KB",
        _ => $"{bytes / (1024.0 * 1024.0):F1} MB",
    };

    public static MediaRef? Parse(string? url)
    {
        const string scheme = "frange-media:";
        if (url is null || !url.StartsWith(scheme, StringComparison.Ordinal)) return null;
        var rest = url[scheme.Length..];
        var q = rest.IndexOf('?');
        var id = q < 0 ? rest : rest[..q];
        if (id.Length == 0) return null;
        var name = id;
        var mime = "application/octet-stream";
        long size = -1;
        if (q >= 0)
        {
            foreach (var pair in rest[(q + 1)..].Split('&'))
            {
                var eq = pair.IndexOf('=');
                if (eq < 0) continue;
                var value = Decode(pair[(eq + 1)..]);
                switch (pair[..eq])
                {
                    case "n": if (value.Length > 0) name = value; break;
                    case "t": mime = value; break;
                    case "s": long.TryParse(value, out size); break;
                }
            }
        }
        return new MediaRef(id, name, mime, size);
    }

    private static string Decode(string s)
    {
        try { return Uri.UnescapeDataString(s.Replace('+', ' ')); }
        catch { return s; }
    }
}
