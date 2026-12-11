using System.Collections.Concurrent;
using System.Net.Http.Headers;
using Windows.Storage;
using Windows.System;

namespace Hermes.Services;

/// <summary>
/// Fetches <c>frange-media:</c> files — <c>GET &lt;bridge&gt;/api/media/&lt;id&gt;</c> with the
/// pairing bearer token. Pulls the pairing from <see cref="App.Bridge"/> lazily (the app is
/// always paired before markdown can contain media). Downloads land in
/// <c>LocalCacheFolder\media</c> keyed by id so a file is fetched once.
/// </summary>
public static class MediaService
{
    private static readonly ConcurrentDictionary<string, byte[]> BytesCache = new();
    private static readonly ConcurrentDictionary<string, Lazy<Task<StorageFile?>>> Pending = new();
    private static HttpClient? _http;
    private static string? _base;

    private static bool Ready()
    {
        var pairing = App.Bridge?.Pairing;
        if (pairing is null) return false;
        var url = BridgeHost.Loopback(pairing.BaseUrl).TrimEnd('/');
        if (_http is null || _base != url)
        {
            _http = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", pairing.Token);
            _base = url;
        }
        return true;
    }

    private static async Task<StorageFolder> CacheDir() =>
        await ApplicationData.Current.LocalCacheFolder.CreateFolderAsync("media", CreationCollisionOption.OpenIfExists);

    private static string SafeName(string name, string id)
    {
        var clean = string.Concat(name.Select(c => char.IsLetterOrDigit(c) || c is '.' or '-' or '_' or '(' or ')' ? c : '_'));
        return clean.Length == 0 ? id : $"{id}-{clean}";
    }

    /// <summary>
    /// Seeds a just-sent attachment under a synthetic <c>local-</c> id so the optimistic bubble
    /// renders the real bytes before (and regardless of) the upload. A <c>local-</c> id only ever
    /// lives in this cache — the bridge never heard of it — so fetch never reaches the network.
    /// The MIME falls back to the file extension when the picker only knew octet-stream.
    /// </summary>
    public static MediaRef StageLocal(string name, string mime, byte[] bytes)
    {
        var id = "local-" + Guid.NewGuid().ToString("N")[..16];
        BytesCache[id] = bytes;
        if (string.IsNullOrEmpty(mime) || mime == "application/octet-stream")
            mime = MediaRef.InferMime(name) ?? "application/octet-stream";
        return new MediaRef(id, name, mime, bytes.Length);
    }

    /// <summary>Raw bytes for a media id: memory → disk → network. Null on any failure.</summary>
    public static async Task<byte[]?> BytesAsync(MediaRef media)
    {
        if (BytesCache.TryGetValue(media.Id, out var hit)) return hit;
        var file = await FileAsync(media);
        if (file is null) return null;
        try
        {
            var bytes = await FileIO.ReadBufferAsync(file);
            var arr = new byte[bytes.Length];
            using var reader = Windows.Storage.Streams.DataReader.FromBuffer(bytes);
            reader.ReadBytes(arr);
            BytesCache[media.Id] = arr;
            return arr;
        }
        catch { return null; }
    }

    /// <summary>The media id as a cached file (downloaded on first call). Null on failure.</summary>
    public static async Task<StorageFile?> FileAsync(MediaRef media)
    {
        var pending = Pending.GetOrAdd(media.Id, _ => new Lazy<Task<StorageFile?>>(() => DownloadAsync(media)));
        try { return await pending.Value; }
        finally
        {
            // Only remove this exact task: another caller may have started a retry.
            ((ICollection<KeyValuePair<string, Lazy<Task<StorageFile?>>>>)Pending)
                .Remove(new(media.Id, pending));
        }
    }

    private static async Task<StorageFile?> DownloadAsync(MediaRef media)
    {
        var dir = await CacheDir();
        var name = SafeName(media.Name, media.Id);
        if (media.Id.StartsWith("local-", StringComparison.Ordinal))
        {
            // A staged just-sent file only ever lives here — the bridge never heard of this
            // id, so the network path could only 404. Restore it from the memory cache when
            // the disk copy is gone (cache eviction); otherwise it is honestly missing.
            if (await dir.TryGetItemAsync(name) is StorageFile localHit) return localHit;
            if (!BytesCache.TryGetValue(media.Id, out var localBytes)) return null;
            try
            {
                var localFile = await dir.CreateFileAsync(name, CreationCollisionOption.ReplaceExisting);
                await FileIO.WriteBytesAsync(localFile, localBytes);
                return localFile;
            }
            catch { return null; }
        }
        if (!Ready()) return null;
        StorageFile? partial = null;
        try
        {
            var existing = await dir.TryGetItemAsync(name);
            if (existing is StorageFile cached) return cached;
            using var response = await _http!.GetAsync($"{_base}/api/media/{media.Id}", HttpCompletionOption.ResponseHeadersRead);
            if (!response.IsSuccessStatusCode) return null;
            var file = partial = await dir.CreateFileAsync(name, CreationCollisionOption.ReplaceExisting);
            await using (var input = await response.Content.ReadAsStreamAsync())
            await using (var output = await file.OpenStreamForWriteAsync())
                await input.CopyToAsync(output);
            return file;
        }
        catch
        {
            if (partial is not null) { try { await partial.DeleteAsync(); } catch { } }
            return null;
        }
    }

    /// <summary>Save the file where the user picked (FileSavePicker). Returns false on cancel/failure.</summary>
    public static async Task<bool> SaveAsAsync(MediaRef media)
    {
        var picker = new Windows.Storage.Pickers.FileSavePicker { SuggestedFileName = media.Name };
        var ext = System.IO.Path.GetExtension(media.Name);
        picker.FileTypeChoices.Add(
            ext.Length > 1 ? ext[1..].ToUpperInvariant() : "File",
            new List<string> { ext.Length > 0 ? ext : "." });
        WinRT.Interop.InitializeWithWindow.Initialize(picker, App.WindowHandle);
        var target = await picker.PickSaveFileAsync();
        if (target is null) return false;
        var bytes = await BytesAsync(media);
        if (bytes is null) return false;
        try { await FileIO.WriteBytesAsync(target, bytes); return true; }
        catch { return false; }
    }

    /// <summary>Open the file in its default handler (a temp/cached copy + Launcher).</summary>
    public static async Task<bool> OpenAsync(MediaRef media)
    {
        var file = await FileAsync(media);
        if (file is null) return false;
        try { return await Launcher.LaunchFileAsync(file); }
        catch { return false; }
    }
}
