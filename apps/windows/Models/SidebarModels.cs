using CommunityToolkit.Mvvm.ComponentModel;

namespace Hermes.Models;

public abstract class SidebarEntry : ObservableObject;

public sealed class SidebarHeader(string label, string? actionLabel = null, bool actionEnabled = true) : SidebarEntry
{
    public string Label { get; } = label;
    public string? ActionLabel { get; } = actionLabel;
    public bool HasAction => !string.IsNullOrEmpty(ActionLabel);
    public bool ActionEnabled { get; } = actionEnabled;
}

/// <summary>A quiet empty-state line inside a sidebar section.</summary>
public sealed class SidebarNote(string text) : SidebarEntry
{
    public string Text { get; } = text;
}

/// <summary>One stable member-colour dot shown on a room row.</summary>
public sealed class SidebarRoomMemberDot(int colorIndex)
{
    public int ColorIndex { get; } = colorIndex;
}

/// <summary>The trailing sidebar dot. Room states deliberately stay distinct from bot presence states.</summary>
public enum SidebarDotState
{
    None,
    ThreadRunning,
    BotWorking,
    BotNeedsAnswer,
    BotIdle,
    BotUnknown,
    RoomRunning,
    RoomBlocked,
    RoomIdle,
    RoomDisbanded,
    RoomUnknown,
}

public sealed partial class SidebarRow(string id, string title, string? source, double lastActive) : SidebarEntry
{
    public string Id { get; } = id;
    public string Title { get; } = title;
    public string? Source { get; } = source;
    public double LastActive { get; } = lastActive;

    /// <summary>Set for a bot (a Hermes profile): the row opens that bot's detail page.</summary>
    public string? BotProfile { get; init; }

    /// <summary>The bot's canonical chat id when the roster knows one; presence never creates it just to measure it.</summary>
    public string? BotCanonicalId { get; init; }

    /// <summary>Set for a coding agent (OpenCode, Devin...): the row starts a new thread with it.</summary>
    public string? AgentId { get; init; }

    /// <summary>Set for a hosted multi-bot room: the row opens the room surface.</summary>
    public string? RoomId { get; init; }

    /// <summary>The room summary used to open the room without waiting for another list read.</summary>
    public RoomSummary? Room { get; set; }

    [ObservableProperty]
    public partial string RoomState { get; set; } = "unknown";

    [ObservableProperty]
    public partial string RoomSubtitle { get; set; } = "";

    [ObservableProperty]
    public partial IReadOnlyList<SidebarRoomMemberDot> RoomMemberDots { get; set; } = [];

    public bool HasSource => !string.IsNullOrEmpty(Source);
    public bool IsBot => BotProfile is not null;
    public bool IsRoom => RoomId is not null;
    public string DisplayTitle => Title;
    public bool HasRoomSubtitle => IsRoom && RoomSubtitle.Length > 0;
    public bool HasRoomMemberDots => IsRoom && RoomMemberDots.Count > 0;

    /// <summary>History rows and recent agent-thread rows may be deleted; bots, rooms and the agent catalogue may not.</summary>
    public bool Deletable => BotProfile is null && AgentId is null && RoomId is null;

    /// <summary>Screen readers announce this; without it they read the type name.</summary>
    public override string ToString() => Title;

    [ObservableProperty]
    public partial bool Active { get; set; }

    /// <summary>What the bridge last said; not observable because it is set before the row is shown.</summary>
    public bool ServerRunning { get; set; }

    /// <summary>The conversation open in the main panel running a reply right now.</summary>
    [ObservableProperty]
    public partial bool LocalRunning { get; set; }

    /// <summary>The trailing dot: a turn is live on the PC, here or elsewhere.</summary>
    public bool Running => ServerRunning || LocalRunning;

    /// <summary>The presence answer the last probe proved for a bot; ordinary conversations do not use it.</summary>
    [ObservableProperty]
    public partial BotPresenceState Presence { get; set; } = BotPresenceState.None;

    /// <summary>A locally started reply is positive working evidence even before the next 15-second probe lands.</summary>
    public BotPresenceState EffectivePresence => IsBot
        ? Running && Presence != BotPresenceState.NeedsAnswer ? BotPresenceState.Working : Presence
        : BotPresenceState.None;

    /// <summary>The exact state the trailing dot represents; XAML only chooses its brush.</summary>
    public SidebarDotState DotState
    {
        get
        {
            if (IsRoom) return RoomState switch
            {
                "running" => SidebarDotState.RoomRunning,
                "blocked" => SidebarDotState.RoomBlocked,
                "disbanded" => SidebarDotState.RoomDisbanded,
                "idle" => SidebarDotState.RoomIdle,
                _ => SidebarDotState.RoomUnknown,
            };
            if (IsBot) return EffectivePresence switch
            {
                BotPresenceState.Working => SidebarDotState.BotWorking,
                BotPresenceState.NeedsAnswer => SidebarDotState.BotNeedsAnswer,
                BotPresenceState.Idle => SidebarDotState.BotIdle,
                BotPresenceState.Unknown => SidebarDotState.BotUnknown,
                _ => SidebarDotState.None,
            };
            return Running ? SidebarDotState.ThreadRunning : SidebarDotState.None;
        }
    }

    /// <summary>Bots and rooms always carry a state dot; history rows only carry the blue running dot.</summary>
    public bool ShowStateDot => IsBot || IsRoom || Running;

    partial void OnLocalRunningChanged(bool value)
    {
        OnPropertyChanged(nameof(Running));
        OnPropertyChanged(nameof(ShowStateDot));
        OnPropertyChanged(nameof(EffectivePresence));
        OnPropertyChanged(nameof(DotState));
    }

    partial void OnPresenceChanged(BotPresenceState value)
    {
        OnPropertyChanged(nameof(EffectivePresence));
        OnPropertyChanged(nameof(DotState));
    }

    partial void OnRoomStateChanged(string value) => OnPropertyChanged(nameof(DotState));
    partial void OnRoomSubtitleChanged(string value) => OnPropertyChanged(nameof(HasRoomSubtitle));
    partial void OnRoomMemberDotsChanged(IReadOnlyList<SidebarRoomMemberDot> value) => OnPropertyChanged(nameof(HasRoomMemberDots));
}

/// <summary>A file the user attached; its bytes stay in memory until the message is sent.</summary>
public sealed class AttachmentItem(string name, string mimeType, byte[] bytes)
{
    public string Name { get; } = name;
    public string MimeType { get; } = mimeType;
    public byte[] Bytes { get; } = bytes;
    public bool SendOriginal { get; set; }
    public bool IsImage => MimeType is "image/png" or "image/jpeg" or "image/jpg" or "image/gif" or "image/webp" or "image/bmp";

    public string SizeText => Bytes.Length switch
    {
        < 1024 => $"{Bytes.Length} B",
        < 1024 * 1024 => $"{Bytes.Length / 1024} KB",
        _ => $"{Bytes.Length / 1024.0 / 1024.0:0.0} MB",
    };
}
