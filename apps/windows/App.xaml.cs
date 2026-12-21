using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Data;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Navigation;

// To learn more about WinUI, the WinUI project structure,
// and more about our project templates, see: http://aka.ms/winui-project-info.

namespace Hermes;

/// <summary>
/// Provides application-specific behavior to supplement the default Application class.
/// </summary>
public partial class App : Application
{
    /// <summary>
    /// The main application window. Use <c>App.Window</c> from any class that needs
    /// the window reference (for dialogs, pickers, interop, etc.).
    /// </summary>
    public static Window Window { get; private set; } = null!;

    /// <summary>True while a Hermes window is the one in front.</summary>
    public static bool IsActive
    {
        get
        {
            // Window.Activated does not always fire for programmatic minimizes,
            // so ask Win32 who owns the foreground window directly.
            var hwnd = GetForegroundWindow();
            if (hwnd == 0) return false;
            GetWindowThreadProcessId(hwnd, out var pid);
            return pid == Environment.ProcessId;
        }
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern nint GetForegroundWindow();

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(nint hWnd, out int processId);

    /// <summary>The paired bridge, once connected.</summary>
    public static Hermes.Services.BridgeClient? Bridge { get; set; }

    /// <summary>The conversation currently open in chat, if any; used by restart-and-resume.</summary>
    public static string? ActiveThreadId { get; set; }

    /// <summary>
    /// The UI thread dispatcher. Use <c>App.DispatcherQueue</c> to marshal calls
    /// to the UI thread. Fully qualified to avoid CS0104 ambiguity with
    /// <see cref="Windows.System.DispatcherQueue"/>.
    /// </summary>
    public static Microsoft.UI.Dispatching.DispatcherQueue DispatcherQueue { get; private set; } = null!;

    /// <summary>
    /// The native window handle (HWND). Use for file pickers,
    /// <c>DataTransferManager</c>, and any WinRT interop that requires
    /// <c>InitializeWithWindow</c>.
    /// </summary>
    /// <summary>Run work on the UI thread and wait for it.</summary>
    public static Task RunOnUiAsync(Func<Task> work)
    {
        var done = new TaskCompletionSource();
        if (!DispatcherQueue.TryEnqueue(async () =>
        {
            try { await work(); done.TrySetResult(); } catch (Exception e) { done.TrySetException(e); }
        })) done.TrySetException(new InvalidOperationException("UI thread unavailable"));
        return done.Task;
    }

    public static nint WindowHandle =>
        WinRT.Interop.WindowNative.GetWindowHandle(Window);

    /// <summary>
    /// Initializes the singleton application object.
    /// </summary>
    public App()
    {
        InitializeComponent();
    }

    /// <summary>
    /// Invoked when the application is launched.
    /// </summary>
    /// <param name="args">Details about the launch request and process.</param>
    protected override void OnLaunched(Microsoft.UI.Xaml.LaunchActivatedEventArgs args)
    {
        DispatcherQueue = Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread();
        var main = new MainWindow();
        Window = main;
        Window.Activate();
        var pairing = Task.Run(Services.Pairing.Load);
        Services.Notifications.Register();
        // A toast click can be what started the process: its thread id waits for the chat page.
        var activated = Microsoft.Windows.AppLifecycle.AppInstance.GetCurrent().GetActivatedEventArgs();
        if (activated.Kind == Microsoft.Windows.AppLifecycle.ExtendedActivationKind.AppNotification &&
            activated.Data is Microsoft.Windows.AppNotifications.AppNotificationActivatedEventArgs toast &&
            toast.Arguments.TryGetValue("thread", out var threadId) && threadId.Length > 0)
        {
            Services.Notifications.PendingThreadId = threadId;
        }
        _ = main.StartAsync(pairing);
    }
}
