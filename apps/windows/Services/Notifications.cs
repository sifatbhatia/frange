using Microsoft.Windows.AppNotifications;
using Microsoft.Windows.AppNotifications.Builder;
using Windows.Storage;

namespace Hermes.Services;

/// <summary>
/// Toasts for when the window is not in front: an approval or question that needs an answer, and a run
/// that finished (or failed) while the user was elsewhere. Clicking a toast activates the window and asks
/// the page (via <see cref="OpenThread"/>) to open that conversation. Off in Settings.
/// </summary>
public static class Notifications
{
    private const string SettingKey = "NotificationsEnabled";
    private static bool _registered;

    /// <summary>The "Notifications" toggle in Settings; on unless the user switched it off.</summary>
    public static bool Enabled
    {
        get => ApplicationData.Current.LocalSettings.Values[SettingKey] is not bool off || off;
        set => ApplicationData.Current.LocalSettings.Values[SettingKey] = value;
    }

    /// <summary>Raised on the UI thread with the thread id carried by a clicked toast.</summary>
    public static event Action<string>? OpenThread;

    /// <summary>A toast can also cold-start the app; the page asks for this once it is ready.</summary>
    public static string? PendingThreadId { get; set; }

    /// <summary>A restart handoff is kept separate from a toast-open handoff.</summary>
    public static string? PendingRestartThreadId { get; set; }

    /// <summary>Pairing changes invalidate every in-memory conversation handoff.</summary>
    public static void ClearTransientHandoffs()
    {
        PendingThreadId = null;
        PendingRestartThreadId = null;
        App.ActiveThreadId = null;
    }

    /// <summary>Packaged apps register once at startup; toasts then survive the window going to the background.</summary>
    public static void Register()
    {
        if (_registered) return;
        try
        {
            AppNotificationManager.Default.NotificationInvoked += (_, e) =>
            {
                if (e.Arguments.TryGetValue("thread", out var threadId) && threadId.Length > 0)
                {
                    var id = threadId;
                    App.DispatcherQueue.TryEnqueue(() =>
                    {
                        App.Window.Activate();
                        OpenThread?.Invoke(id);
                    });
                }
            };
            AppNotificationManager.Default.Register();
            _registered = true;
        }
        catch
        {
            // Toasts are best-effort: an unpackaged run just goes without them.
        }
    }

    public static void Show(string title, string? body, string threadId)
    {
        if (!_registered || !Enabled) return;
        try
        {
            var builder = new AppNotificationBuilder().AddText(title);
            if (!string.IsNullOrEmpty(body)) builder.AddText(body);
            builder.AddArgument("thread", threadId);
            AppNotificationManager.Default.Show(builder.BuildNotification());
        }
        catch { /* a failed toast must never break a run */ }
    }
}
