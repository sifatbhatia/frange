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

    protected override DataTemplate? SelectTemplateCore(object item) => item switch
    {
        UserItem => User,
        AssistantItem => Assistant,
        WorkItem => Work,
        PromptItem => Prompt,
        ActivityItem => Activity,
        _ => null,
    };

    protected override DataTemplate? SelectTemplateCore(object item, DependencyObject container) => SelectTemplateCore(item);
}
