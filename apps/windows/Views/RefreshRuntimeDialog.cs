using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Hermes.Views;

/// <summary>The chat's "Refresh runtime" choice: MCP tools, the system prompt, or both.
/// The copy is honest about the price — each refreshed session pays one prompt-cache miss. */
public static class RefreshRuntimeDialog
{
    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    public const string CostCopy = "This costs one cache-breaking turn: the next reply re-reads the tools and prompt from scratch.";

    public static async Task<string?> ShowAsync(XamlRoot root)
    {
        var mcp = new RadioButton { Content = "MCP tools", GroupName = "mode", IsChecked = true };
        var prompt = new RadioButton { Content = "System prompt", GroupName = "mode" };
        var both = new RadioButton { Content = "Both", GroupName = "mode" };
        var panel = new StackPanel
        {
            Spacing = 10,
            Width = 400,
            Children =
            {
                new TextBlock { Text = "Reload this chat’s runtime", FontSize = 17, Foreground = Res("HermesTextBright") },
                mcp, prompt, both,
                new TextBlock { Text = CostCopy, FontSize = 13, Foreground = Res("HermesTextDim"), TextWrapping = TextWrapping.Wrap },
            },
        };
        var dialog = new ContentDialog
        {
            XamlRoot = root,
            Title = "Refresh runtime",
            Content = panel,
            PrimaryButtonText = "Refresh",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.Primary,
            Background = Res("HermesRaised"),
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return null;
        return prompt.IsChecked == true ? "prompt" : both.IsChecked == true ? "both" : "mcp";
    }

    public static async Task<bool> ConfirmAsync(XamlRoot root, string? message)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = root,
            Title = "Reload MCP for every chat?",
            Content = new TextBlock
            {
                Text = string.IsNullOrWhiteSpace(message)
                    ? $"Reloading MCP refreshes every chat of this profile. {CostCopy}"
                    : $"{message} {CostCopy}",
                FontSize = 14,
                Foreground = Res("HermesText"),
                TextWrapping = TextWrapping.Wrap,
            },
            PrimaryButtonText = "Reload",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.Close,
            Background = Res("HermesRaised"),
        };
        return await dialog.ShowAsync() == ContentDialogResult.Primary;
    }
}