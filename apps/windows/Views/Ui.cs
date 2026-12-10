using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Hermes.Models;

namespace Hermes;

/// <summary>Small helpers x:Bind templates call: bool to Visibility, and the chevron that shows a fold's state.</summary>
public static class Ui
{
    public static Visibility Show(bool value) => value ? Visibility.Visible : Visibility.Collapsed;
    public static Visibility Hide(bool value) => value ? Visibility.Collapsed : Visibility.Visible;
    public static string Chevron(bool expanded) => expanded ? "\uE70D" : "\uE76C";
    private static readonly Microsoft.UI.Xaml.Media.SolidColorBrush Clear = new(Microsoft.UI.Colors.Transparent);

    public static Microsoft.UI.Xaml.Media.Brush RowBackground(bool active) =>
        active ? (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["HermesBubble"] : Clear;

    private static Microsoft.UI.Xaml.Media.Brush Brush(string key) => (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources[key];

    public static Microsoft.UI.Xaml.Media.Brush RowRule(bool active) => active ? Brush("HermesLink") : Clear;
    public static Microsoft.UI.Xaml.Media.Brush RowText(bool active) => Brush(active ? "HermesTextBright" : "HermesTextDim");

    private static readonly Microsoft.UI.Xaml.Media.Brush[] RoomPalette =
    [
        new Microsoft.UI.Xaml.Media.SolidColorBrush(Windows.UI.Color.FromArgb(255, 0x8D, 0xB8, 0xE8)), // blue — the app accent
        new Microsoft.UI.Xaml.Media.SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xB5, 0xC9, 0x9A)), // green
        new Microsoft.UI.Xaml.Media.SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xD9, 0xA8, 0x6C)), // ochre
        new Microsoft.UI.Xaml.Media.SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xC3, 0xA6, 0xD8)), // violet
        new Microsoft.UI.Xaml.Media.SolidColorBrush(Windows.UI.Color.FromArgb(255, 0x94, 0xBF, 0xB8)), // teal
        new Microsoft.UI.Xaml.Media.SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xE0, 0xC9, 0x8A)), // yellow
        new Microsoft.UI.Xaml.Media.SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xD9, 0x8C, 0xA6)), // rose
        new Microsoft.UI.Xaml.Media.SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xA9, 0xB7, 0xC6)), // slate
    ];

    /// <summary>The exact eight-colour room palette, indexed modulo eight like Android's RoomColors.</summary>
    public static Microsoft.UI.Xaml.Media.Brush RoomBrush(int colorIndex) => RoomPalette[Math.Abs(colorIndex) % RoomPalette.Length];

    public static Microsoft.UI.Xaml.Media.Brush RoomToneBrush(string? tone) => tone switch
    {
        "error" => Brush("HermesError"),
        "routing" => Brush("HermesLink"),
        _ => Brush("HermesTextDim"),
    };

    public static Microsoft.UI.Xaml.Media.Brush SidebarDotBrush(SidebarDotState state) => state switch
    {
        SidebarDotState.ThreadRunning => Brush("HermesLink"),
        SidebarDotState.BotWorking => Brush("HermesWorking"),
        SidebarDotState.BotNeedsAnswer => Brush("HermesNeedsAnswer"),
        SidebarDotState.BotIdle => Brush("HermesIdle"),
        SidebarDotState.BotUnknown => Brush("HermesUnknown"),
        SidebarDotState.RoomRunning => Brush("HermesLink"),
        SidebarDotState.RoomBlocked => Brush("HermesError"),
        SidebarDotState.RoomDisbanded => Brush("HermesBorderStrong"),
        SidebarDotState.RoomIdle => Brush("HermesTextFaint"),
        SidebarDotState.RoomUnknown => Brush("HermesTextFaint"),
        _ => Clear,
    };

    /// <summary>Green when working, amber when the human must answer, dim when idle, almost invisible when unknown.</summary>
    public static Microsoft.UI.Xaml.Media.Brush PresenceBrush(BotPresenceState state) => state switch
    {
        BotPresenceState.Working => Brush("HermesWorking"),
        BotPresenceState.NeedsAnswer => Brush("HermesNeedsAnswer"),
        BotPresenceState.Idle => Brush("HermesIdle"),
        BotPresenceState.Unknown => Brush("HermesUnknown"),
        _ => Brush("HermesLink"),
    };
    public static string Today() => DateTime.Now.ToString("dddd d MMMM");
    public static string ModelLabel(string name) => name + " ▾";

    /// <summary>A coding agent owns its model, so there is no picker arrow.</summary>
    public static string ModelLabel(string name, bool agent) => agent ? name : name + " ▾";

    public static string Short(string? text, int max) => string.IsNullOrEmpty(text) ? "" : text.Length <= max ? text : text[..max] + "…";
}

/// <summary>Picks the template for each kind of transcript item.</summary>
public sealed class ChatTemplateSelector : DataTemplateSelector
{
    public DataTemplate? User { get; set; }
    public DataTemplate? Assistant { get; set; }
    public DataTemplate? Work { get; set; }
    public DataTemplate? Prompt { get; set; }
    public DataTemplate? Activity { get; set; }
    public DataTemplate? BrowserLive { get; set; }
    public DataTemplate? Note { get; set; }
    public DataTemplate? System { get; set; }

    protected override DataTemplate? SelectTemplateCore(object item) => item switch
    {
        NoteItem => Note,
        UserItem => User,
        AssistantItem => Assistant,
        WorkItem => Work,
        PromptItem => Prompt,
        ActivityItem => Activity,
        BrowserLiveItem => BrowserLive,
        SystemItem => System,
        _ => null,
    };

    protected override DataTemplate? SelectTemplateCore(object item, DependencyObject container) => SelectTemplateCore(item);
}

/// <summary>Day headings and conversation rows in the sidebar.</summary>
public sealed class SidebarTemplateSelector : DataTemplateSelector
{
    public DataTemplate? Header { get; set; }
    public DataTemplate? Row { get; set; }
    public DataTemplate? Note { get; set; }

    protected override DataTemplate? SelectTemplateCore(object item) => item switch
    {
        SidebarHeader => Header,
        SidebarNote => Note,
        _ => Row,
    };

    protected override DataTemplate? SelectTemplateCore(object item, DependencyObject container) => SelectTemplateCore(item);
}

/// <summary>Picks the template for each kind of room transcript row.</summary>
public sealed class RoomTemplateSelector : DataTemplateSelector
{
    public DataTemplate? User { get; set; }
    public DataTemplate? Member { get; set; }
    public DataTemplate? System { get; set; }
    public DataTemplate? Round { get; set; }
    public DataTemplate? Approval { get; set; }
    public DataTemplate? UnreadableApproval { get; set; }

    protected override DataTemplate? SelectTemplateCore(object item) => item switch
    {
        RoomUserRowItem => User,
        RoomMemberRowItem => Member,
        RoomApprovalRowItem => Approval,
        RoomUnreadableApprovalRowItem => UnreadableApproval,
        RoomRoundRowItem => Round,
        RoomSystemRowItem => System,
        _ => null,
    };

    protected override DataTemplate? SelectTemplateCore(object item, DependencyObject container) => SelectTemplateCore(item);
}
