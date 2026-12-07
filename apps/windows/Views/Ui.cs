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

    protected override DataTemplate? SelectTemplateCore(object item) => item is SidebarHeader ? Header : Row;

    protected override DataTemplate? SelectTemplateCore(object item, DependencyObject container) => SelectTemplateCore(item);
}
