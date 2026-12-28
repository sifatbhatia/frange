
using System.Diagnostics;
using System.Globalization;
using System.Text.Json;

namespace Hermes.Services;

/// <summary>Conservative local preparation. The attachment snapshot remains the source of truth for retries and Original.</summary>
internal static class AttachmentPreparation
{
    internal sealed record Prepared(string Name, string Mime, byte[] Bytes);

    public static async Task<Prepared> PrepareAsync(string name, string mime, byte[] bytes, bool sendOriginal, CancellationToken ct)
    {
        var original = new Prepared(name, mime, bytes);
        var suffix = Path.GetExtension(name).ToLowerInvariant();
        if (sendOriginal || suffix is not (".mp4" or ".mov") || bytes.Length < 2 * 1024 * 1024)
            return original;

        var encoder = FindEncoder();
        if (encoder is null) return original;

        var directory = Directory.CreateTempSubdirectory("interfrange-media-");
        var source = Path.Combine(directory.FullName, "original" + suffix);
        var output = Path.Combine(directory.FullName, "prepared.mp4");
        try
        {
            await File.WriteAllBytesAsync(source, bytes, ct);
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
            deadline.CancelAfter(TimeSpan.FromMinutes(2));
            var probe = await RunAsync(Path.Combine(Path.GetDirectoryName(encoder)!, "ffprobe.exe"),
                ["-v", "error", "-protocol_whitelist", "file", "-show_streams", "-of", "json", source], deadline.Token);
            if (!CanTranscode(probe, bytes.Length, out var videoFilter)) return original;
            var encoded = await RunAsync(encoder,
                ["-nostdin", "-v", "error", "-filter_threads", "2", "-threads:v", "2", "-protocol_whitelist", "file", "-i", source,
                 "-map", "0:v:0", "-map", "0:a:0?", "-vf", videoFilter, "-c:v", "libx264",
                 "-crf", "18", "-preset", "fast", "-threads:v", "2", "-x264-params", "lookahead-threads=1:rc-lookahead=15",
                 "-c:a", "aac", "-b:a", "192k",
                 "-movflags", "+faststart", "-fs", (bytes.Length * 4L / 5).ToString(CultureInfo.InvariantCulture), output],
                 deadline.Token);
            if (encoded is null || !File.Exists(output)) return original;
            // -fs bounds disk writes, but a capped MP4 can still look valid. Verify both duration and a useful size reduction.
            var size = new FileInfo(output).Length;
            if (size <= 0 || size >= bytes.Length * 4L / 5) return original;
            var duration = await RunAsync(Path.Combine(Path.GetDirectoryName(encoder)!, "ffprobe.exe"),
                ["-v", "error", "-protocol_whitelist", "file", "-show_streams", "-of", "json", output], deadline.Token);
            if (VideoDuration(probe) is not double sourceDuration || VideoDuration(duration) is not double outputDuration ||
                Math.Abs(sourceDuration - outputDuration) > 0.12) return original;
            return new Prepared(Path.ChangeExtension(name, ".mp4"), "video/mp4", await File.ReadAllBytesAsync(output, ct));
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return original; }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception or JsonException)
        {
            ct.ThrowIfCancellationRequested();
            return original;
        }
        finally
        {
            // This directory is freshly allocated above and holds at most our two temporary files.
            try { File.Delete(output); File.Delete(source); directory.Delete(); }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        }
    }

    private static string? FindEncoder()
    {
        var explicitPath = Environment.GetEnvironmentVariable("INTERFRANGE_FFMPEG");
        if (!string.IsNullOrWhiteSpace(explicitPath) && Path.IsPathFullyQualified(explicitPath) && HasPair(explicitPath))
            return explicitPath;
        var tools = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "hermes", "tools");
        try
        {
            if (!Directory.Exists(tools)) return null;
            return Directory.EnumerateDirectories(tools, "ffmpeg-*")
                .OrderDescending(StringComparer.OrdinalIgnoreCase)
                .Select(path => Path.Combine(path, "bin", "ffmpeg.exe")).FirstOrDefault(HasPair);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return null; }
    }

    private static bool HasPair(string path) =>
        File.Exists(path) && File.Exists(Path.Combine(Path.GetDirectoryName(path)!, "ffprobe.exe"));

    private static bool CanTranscode(string? json, long size, out string filter)
    {
        filter = "";
        if (json is null) return false;
        using var probe = JsonDocument.Parse(json);
        var streams = probe.RootElement.GetProperty("streams").EnumerateArray().ToArray();
        var videos = streams.Where(stream => Field(stream, "codec_type") == "video").ToArray();
        if (videos.Length != 1 || streams.Length > 2 || streams.Any(stream => Field(stream, "codec_type") is not ("video" or "audio")))
            return false;
        var video = videos[0];
        if (Field(video, "codec_name") != "h264" || Field(video, "pix_fmt") is not ("yuv420p" or "yuvj420p") ||
            Field(video, "color_transfer") is not (null or "bt709" or "smpte170m" or "iec61966-2-1" or "unknown") ||
            !ReadRatio(Field(video, "avg_frame_rate"), out var fps) || fps is <= 0 or > 60 ||
            !ReadPositive(Field(video, "duration"), out var seconds) ||
            size * 8d / seconds < 5_000_000 || video.TryGetProperty("side_data_list", out _))
            return false;
        var width = video.GetProperty("width").GetInt32();
        var height = video.GetProperty("height").GetInt32();
        var portrait = width < height;
        var scale = Math.Min((portrait ? 1080d : 1920d) / width, (portrait ? 1920d : 1080d) / height);
        if (scale < 1)
        {
            var targetWidth = Math.Max(2, (int)(width * scale / 2) * 2);
            var targetHeight = Math.Max(2, (int)(height * scale / 2) * 2);
            filter = $"scale={targetWidth}:{targetHeight}:flags=lanczos";
        }
        else
        {
            if (size * 8d / seconds < 9_000_000) return false;
            filter = "null";
        }
        return true;
    }

    private static double? VideoDuration(string? json)
    {
        if (json is null) return null;
        using var probe = JsonDocument.Parse(json);
        var video = probe.RootElement.GetProperty("streams").EnumerateArray()
            .FirstOrDefault(stream => Field(stream, "codec_type") == "video");
        return video.ValueKind != JsonValueKind.Undefined && ReadPositive(Field(video, "duration"), out var seconds)
            ? seconds : null;
    }

    private static string? Field(JsonElement element, string key) =>
        element.TryGetProperty(key, out var field) && field.ValueKind == JsonValueKind.String ? field.GetString() : null;

    private static bool ReadPositive(string? value, out double parsed) =>
        double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out parsed) && double.IsFinite(parsed) && parsed > 0;

    private static bool ReadRatio(string? value, out double ratio)
    {
        ratio = 0;
        var parts = value?.Split('/');
        if (parts is not { Length: 2 } || !ReadPositive(parts[0], out var a) || !ReadPositive(parts[1], out var b))
            return false;
        ratio = a / b;
        return true;
    }

    private static async Task<string?> RunAsync(string executable, string[] arguments, CancellationToken ct)
    {
        var start = new ProcessStartInfo(executable)
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
        };
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        using var process = Process.Start(start);
        if (process is null) return null;
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        try { await process.WaitForExitAsync(ct); }
        catch (OperationCanceledException)
        {
            try { process.Kill(); }
            catch (InvalidOperationException) when (process.HasExited) { }
            await process.WaitForExitAsync();
            throw;
        }
        finally { await stderr; }
        return process.ExitCode == 0 ? await stdout : null;
    }
}
