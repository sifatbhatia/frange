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
        // Historical refs carry no `t` (or a plain octet-stream): the extension is the only hint.
        if (mime == "application/octet-stream")
            mime = InferMime(name) ?? mime;
        return new MediaRef(id, name, mime, size);
    }

    private static readonly Dictionary<string, string> ExtMime = new()
    {
        // images
        ["png"] = "image/png", ["jpg"] = "image/jpeg", ["jpeg"] = "image/jpeg",
        ["gif"] = "image/gif", ["webp"] = "image/webp", ["heic"] = "image/heic",
        ["heif"] = "image/heif", ["avif"] = "image/avif", ["bmp"] = "image/bmp",
        // audio
        ["mp3"] = "audio/mpeg", ["wav"] = "audio/wav", ["m4a"] = "audio/mp4",
        ["ogg"] = "audio/ogg", ["opus"] = "audio/opus", ["flac"] = "audio/flac",
        // video
        ["mp4"] = "video/mp4", ["mov"] = "video/quicktime", ["webm"] = "video/webm",
        ["mkv"] = "video/x-matroska",
        // documents
        ["pdf"] = "application/pdf",
    };

    /// <summary>MIME for a bare ref whose <c>t</c> param is missing, inferred from the file extension.</summary>
    public static string? InferMime(string name)
    {
        var dot = name.LastIndexOf('.');
        if (dot < 0 || dot == name.Length - 1) return null;
        return ExtMime.TryGetValue(name[(dot + 1)..].ToLowerInvariant(), out var mime) ? mime : null;
    }

    /// <summary>
    /// A bare historical <c>frange-media:&lt;id&gt;</c> carries no params: the markdown label is the
    /// only place the filename survives. Applies the label as the name and MIME hint when the ref
    /// itself has neither — a no-op for refs that already know who they are.
    /// </summary>
    public MediaRef WithLabelFallback(string label)
    {
        if (label.Length == 0 || Name != Id) return this;
        return this with
        {
            Name = label,
            Mime = Mime == "application/octet-stream" ? InferMime(label) ?? Mime : Mime,
        };
    }

    /// <summary>One whole-line media tag: <c>![n](frange-media:id?…)</c> (embed) or <c>[n](…)</c> (link).</summary>
    private static readonly System.Text.RegularExpressions.Regex TagLineRegex = new(
        @"^(!)?\[([^]]*)\]\((frange-media:[^)\s]+)\)\s*$",
        System.Text.RegularExpressions.RegexOptions.Compiled);

    /// <summary>
    /// A line that is exactly one frange-media markdown tag → (label, ref, embed). Null for any
    /// other content. The label restores the filename of a bare historical ref.
    /// </summary>
    public static (string Label, MediaRef Ref, bool Embed)? TagLine(string line)
    {
        var m = TagLineRegex.Match(line.Trim());
        if (!m.Success) return null;
        var media = Parse(m.Groups[3].Value);
        if (media is null) return null;
        var label = m.Groups[2].Value;
        media = media.WithLabelFallback(label);
        return (label.Length > 0 ? label : media.Name, media, m.Groups[1].Success);
    }

    private static string Decode(string s)
    {
        try { return Uri.UnescapeDataString(s.Replace('+', ' ')); }
        catch { return s; }
    }
}
