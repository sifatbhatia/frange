using System.Security.Cryptography;
using System.Text;
using Windows.Security.Cryptography;
using Windows.Security.Cryptography.DataProtection;
using Windows.Storage;
using Windows.Storage.Streams;

namespace Hermes.Services;

/// <summary>
/// Per-conversation draft persistence. One file per bridge+destination, encrypted for the local
/// user (DPAPI "LOCAL=user") under the app's LocalFolder — the drafts are user text, not secrets,
/// but they do not belong in plaintext. Writes are atomic (temp file + replace) and serialized
/// per file; callers debounce. Nothing here ever replays a draft: restoring is the view model's
/// explicit decision, sending clears, and no automatic send exists anywhere in this class.
/// </summary>
public sealed class ConversationDrafts
{
    private readonly string _baseUrl;
    private readonly Dictionary<string, Task> _writes = new();
    private readonly object _gate = new();

    public ConversationDrafts(string baseUrl)
    {
        _baseUrl = baseUrl;
    }

    /// <summary>Lowercase scheme+host, no trailing slashes — the same bridge spelled two ways shares its drafts.</summary>
    public static string NormalizeBaseUrl(string baseUrl)
    {
        var trimmed = baseUrl.Trim();
        return Uri.TryCreate(trimmed, UriKind.Absolute, out var uri)
            ? $"{uri.Scheme.ToLowerInvariant()}://{uri.Host.ToLowerInvariant()}:{uri.Port}{uri.AbsolutePath.TrimEnd('/')}"
            : trimmed.TrimEnd('/').ToLowerInvariant();
    }

    /// <summary>The storage key for a destination (bot:&lt;profile&gt;, thread:&lt;id&gt; or new), scoped to this bridge.</summary>
    public static string Key(string baseUrl, string destination)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(NormalizeBaseUrl(baseUrl) + "\n" + destination));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    /// <summary>Restore applies only to a real stored draft the user has not typed over or navigated away from.</summary>
    public static bool ShouldRestore(string? stored, bool userTyped, bool switched) =>
        !string.IsNullOrEmpty(stored) && !userTyped && !switched;

    private string FileName(string destination) => "draft-" + Key(_baseUrl, destination) + ".bin";

    private static async Task<IBuffer> ProtectAsync(byte[] plain)
    {
        var provider = new DataProtectionProvider("LOCAL=user");
        var input = CryptographicBuffer.CreateFromByteArray(plain);
        return await provider.ProtectAsync(input);
    }

    private static async Task<byte[]> UnprotectAsync(IBuffer protectedBuffer)
    {
        var provider = new DataProtectionProvider();
        var plain = await provider.UnprotectAsync(protectedBuffer);
        CryptographicBuffer.CopyToByteArray(plain, out byte[] bytes);
        return bytes;
    }

    private async Task<StorageFile?> FileForAsync(string name, bool create)
    {
        var folder = ApplicationData.Current.LocalFolder;
        try
        {
            return await folder.GetFileAsync(name);
        }
        catch (FileNotFoundException)
        {
            return create ? await folder.CreateFileAsync(name, CreationCollisionOption.OpenIfExists) : null;
        }
    }

    /// <summary>Read the stored draft text, or null when none exists or the bytes no longer belong to this user.</summary>
    public async Task<string?> LoadAsync(string destination)
    {
        // A queued write for this key must land first — reading underneath it would resurrect a cleared draft.
        Task? pending;
        lock (_gate) pending = _writes.TryGetValue(destination, out var write) ? write : null;
        if (pending is not null) try { await pending; } catch { }
        try
        {
            var file = await FileForAsync(FileName(destination), create: false);
            if (file is null) return null;
            var buffer = await FileIO.ReadBufferAsync(file);
            if (buffer.Length == 0) return null;
            return Encoding.UTF8.GetString(await UnprotectAsync(buffer));
        }
        catch
        {
            // A corrupt or foreign draft is worth nothing — losing it beats crashing the open path.
            return null;
        }
    }

    private async Task WriteCoreAsync(string destination, string text)
    {
        var folder = ApplicationData.Current.LocalFolder;
        var name = FileName(destination);
        if (text.Length == 0)
        {
            try
            {
                var stale = await FileForAsync(name, create: false);
                if (stale is not null) await stale.DeleteAsync();
            }
            catch { }
            return;
        }
        var protectedBuffer = await ProtectAsync(Encoding.UTF8.GetBytes(text));
        var temp = await folder.CreateFileAsync(name + ".tmp", CreationCollisionOption.ReplaceExisting);
        await FileIO.WriteBufferAsync(temp, protectedBuffer);
        // Replace atomically: a crash mid-write leaves either the old draft or none, never half of one.
        var final = await folder.CreateFileAsync(name, CreationCollisionOption.OpenIfExists);
        await temp.MoveAndReplaceAsync(final);
    }

    /// <summary>Serialized per destination: later writes never interleave with earlier ones.</summary>
    public Task SaveAsync(string destination, string text)
    {
        Task write;
        lock (_gate)
        {
            var previous = _writes.TryGetValue(destination, out var pending) ? pending : Task.CompletedTask;
            write = previous.ContinueWith(_ => WriteCoreAsync(destination, text), TaskScheduler.Default).Unwrap();
            _writes[destination] = write;
        }
        return write;
    }

}

/// <summary>
/// The pure editing half of draft persistence, testable without a disk. Edits capture the text
/// against the destination they were typed in; Select flushes the old destination before moving,
/// so text can never leak across conversations. Revision increments on every edit and every
/// switch — a restore captured against it is abandoned by any later user edit, including typing
/// and then clearing back to empty. Flush submits the pending edit exactly once.
/// </summary>
public sealed class DraftBuffer
{
    private readonly Action<string, string> _save;
    private string? _pendingDestination;
    private string? _pendingText;

    public DraftBuffer(Action<string, string> save, string destination = "new")
    {
        _save = save;
        Destination = destination;
    }

    public string Destination { get; private set; }
    public int Revision { get; private set; }
    public bool HasPending => _pendingText is not null;

    public void Edit(string value)
    {
        Revision++;
        _pendingDestination = Destination;
        _pendingText = value;
    }

    /// <summary>Submit the pending edit once, to the destination it was typed in. Safe to call redundantly.</summary>
    public void Flush()
    {
        if (_pendingText is null || _pendingDestination is null) return;
        var destination = _pendingDestination;
        var text = _pendingText;
        _pendingDestination = null;
        _pendingText = null;
        _save(destination, text);
    }

    /// <summary>Move to another conversation: the old one's pending text is flushed first, never carried or lost.</summary>
    public void Select(string destination)
    {
        Flush();
        Revision++;
        Destination = destination;
    }
}
