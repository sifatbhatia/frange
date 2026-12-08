using Hermes.Models;
using Hermes.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Navigation;

namespace Hermes;

public sealed partial class AutomationPage : Page
{
    public AutomationViewModel ViewModel { get; private set; } = null!;

    public AutomationPage()
    {
        InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        ViewModel = new AutomationViewModel(App.Bridge!);
        Bindings.Update();
        await ViewModel.LoadAsync();
    }

    private void OnBack(object sender, RoutedEventArgs e)
    {
        if (Frame.CanGoBack) Frame.GoBack();
    }

    private async void OnRefresh(object sender, RoutedEventArgs e) => await ViewModel.LoadAsync();

    private void OnFilterClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: string group }) ViewModel.SetGroup(group);
    }

    private async void OnArchivedChanged(object sender, RoutedEventArgs e)
    {
        if (ViewModel is null) return;
        await ViewModel.SetIncludeArchivedAsync(ArchivedCheckBox.IsChecked == true);
    }

    private void OnItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is AutomationItem item) ViewModel.SelectedItem = item;
    }

    private async void OnQuickToggleCron(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: AutomationItem item })
            await ViewModel.ToggleCronAsync(item);
    }

    private async void OnSelectedToggleCron(object sender, RoutedEventArgs e)
    {
        if (ViewModel.SelectedItem is { IsCron: true } item)
            await ViewModel.ToggleCronAsync(item);
    }

    private async void OnSelectedRemoveCron(object sender, RoutedEventArgs e)
    {
        if (ViewModel.SelectedItem is not { IsCron: true } item) return;
        var confirm = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = $"Remove “{item.Title}”?",
            Content = "This removes the scheduled job from Hermes.",
            PrimaryButtonText = "Remove",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.None,
            Background = (Brush)Application.Current.Resources["HermesRaised"],
        };
        if (await confirm.ShowAsync() == ContentDialogResult.Primary)
            await ViewModel.RemoveCronAsync(item);
    }

    private async void OnNewJob(object sender, RoutedEventArgs e)
    {
        var nameBox = new TextBox { Header = "Name (optional)", PlaceholderText = "morning-digest" };
        var scheduleBox = new TextBox { Header = "Schedule (cron expression or interval)", PlaceholderText = "0 9 * * *" };
        var deliverBox = new TextBox { Header = "Deliver (optional)", PlaceholderText = "local or inbox", Text = "local" };
        var promptBox = new TextBox
        {
            Header = "Prompt",
            PlaceholderText = "What should Hermes do when this job fires?",
            AcceptsReturn = true,
            TextWrapping = TextWrapping.Wrap,
            MinHeight = 96,
        };
        var panel = new StackPanel { Spacing = 10, MinWidth = 400 };
        panel.Children.Add(nameBox);
        panel.Children.Add(scheduleBox);
        panel.Children.Add(deliverBox);
        panel.Children.Add(promptBox);

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "New scheduled job",
            Content = panel,
            PrimaryButtonText = "Create",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.Primary,
            Background = (Brush)Application.Current.Resources["HermesRaised"],
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        if (string.IsNullOrWhiteSpace(scheduleBox.Text) || string.IsNullOrWhiteSpace(promptBox.Text))
        {
            ViewModel.Error = "Schedule and prompt are required.";
            return;
        }
        await ViewModel.CreateCronAsync(nameBox.Text, scheduleBox.Text, promptBox.Text, deliverBox.Text);
    }
}
