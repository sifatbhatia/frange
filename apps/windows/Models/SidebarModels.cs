using CommunityToolkit.Mvvm.ComponentModel;

namespace Hermes.Models;

public abstract class SidebarEntry : ObservableObject;

public sealed class SidebarHeader(string label) : SidebarEntry
{
    public string Label { get; } = label;
}

public sealed partial class SidebarRow(string id, string title, string? source, double lastActive) : SidebarEntry
{
    public string Id { get; } = id;
    public string Title { get; } = title;
    public string? Source { get; } = source;
    public double LastActive { get; } = lastActive;

    /// <summary>Set for a bot (a Hermes profile): the row opens that bot's permanent chat.</summary>
    public string? BotProfile { get; init; }

    /// <summary>Set for a coding agent (OpenCode, Devin...): the row starts a new thread with it.</summary>
    public string? AgentId { get; init; }
    public bool HasSource => !string.IsNullOrEmpty(Source);

    /// <summary>History rows and recent agent-thread rows may be deleted; bots and the agent catalogue may not.</summary>
    public bool Deletable => BotProfile is null && AgentId is null;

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

    partial void OnLocalRunningChanged(bool value) => OnPropertyChanged(nameof(Running));
}

/// <summary>A file the user attached; its bytes stay in memory until the message is sent.</summary>
public sealed class AttachmentItem(string name, string mimeType, byte[] bytes)
{
    public string Name { get; } = name;
    public string MimeType { get; } = mimeType;
    public byte[] Bytes { get; } = bytes;
    public bool IsImage => MimeType is "image/png" or "image/jpeg" or "image/jpg" or "image/gif" or "image/webp" or "image/bmp";

    public string SizeText => Bytes.Length switch
    {
        < 1024 => $"{Bytes.Length} B",
        < 1024 * 1024 => $"{Bytes.Length / 1024} KB",
        _ => $"{Bytes.Length / 1024.0 / 1024.0:0.0} MB",
    };
}
