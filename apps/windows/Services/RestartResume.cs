using Windows.Storage;

namespace Hermes.Services;

/// <summary>Restart preferences for returning to the conversation that was open.</summary>
public static class RestartResume
{
    public const string SettingKey = "RestartResumeCurrentChat";

    public static bool Enabled
    {
        get => ApplicationData.Current.LocalSettings.Values[SettingKey] is bool on && on;
        set => ApplicationData.Current.LocalSettings.Values[SettingKey] = value;
    }

    public static RestartResumePlan Plan(bool autoResume, string? activeThreadId)
    {
        var threadId = activeThreadId?.Trim();
        // ChatPage uses this marker for ACP/coding-agent threads. They are not
        // Hermes sessions and must not be reopened through the Hermes route.
        var resumable = !string.IsNullOrWhiteSpace(threadId) &&
            !threadId.StartsWith("agent:", StringComparison.OrdinalIgnoreCase);
        var resume = autoResume && resumable;
        return new RestartResumePlan(resume, resume ? threadId : null);
    }
}

public sealed record RestartResumePlan(bool Resume, string? ThreadId);
