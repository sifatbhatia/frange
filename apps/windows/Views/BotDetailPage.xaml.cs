using Hermes.Models;
using Hermes.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Hermes;

public sealed partial class BotDetailPage : Page
{
    public BotDetailViewModel ViewModel { get; private set; } = null!;
    private SidebarRow? _presenceRow;

    public BotDetailPage()
    {
        InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        if (e.Parameter is not BotDetailNavigation navigation)
        {
            if (Frame.CanGoBack) Frame.GoBack();
            return;
        }

        ViewModel = new BotDetailViewModel(App.Bridge!, navigation.Profile, navigation.Title, navigation.CanonicalId);
        _presenceRow = navigation.PresenceRow;
        if (_presenceRow is not null)
        {
            // The sidebar already owns the 15-second probe loop. Subscribe to its row rather
            // than starting a second poller; the cached ChatPage timer keeps running underneath.
            ViewModel.Presence = _presenceRow.EffectivePresence;
            _presenceRow.PropertyChanged += OnPresenceRowChanged;
        }
        Bindings.Update();
        await ViewModel.LoadAsync(refreshPresence: _presenceRow is null);
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        if (_presenceRow is not null) _presenceRow.PropertyChanged -= OnPresenceRowChanged;
        _presenceRow = null;
        base.OnNavigatedFrom(e);
    }

    private void OnPresenceRowChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(SidebarRow.EffectivePresence) && _presenceRow is not null)
            ViewModel.Presence = _presenceRow.EffectivePresence;
    }

    private void OnBack(object sender, RoutedEventArgs e)
    {
        if (Frame.CanGoBack) Frame.GoBack();
    }

    /// <summary>Go back to the cached chat page; it performs the existing `/api/bots/open` flow itself.</summary>
    private void OnOpenDm(object sender, RoutedEventArgs e)
    {
        ChatPage.QueueBotOpen(ViewModel.Profile, ViewModel.Title);
        if (Frame.CanGoBack) Frame.GoBack();
        else Frame.Navigate(typeof(ChatPage));
    }

    private void OnToggleSkills(object sender, RoutedEventArgs e) => ViewModel.SkillsExpanded = !ViewModel.SkillsExpanded;
    private void OnToggleToolsets(object sender, RoutedEventArgs e) => ViewModel.ToolsetsExpanded = !ViewModel.ToolsetsExpanded;
    private void OnToggleMcp(object sender, RoutedEventArgs e) => ViewModel.McpExpanded = !ViewModel.McpExpanded;
    private void OnToggleCron(object sender, RoutedEventArgs e) => ViewModel.CronExpanded = !ViewModel.CronExpanded;
    private void OnToggleSoul(object sender, RoutedEventArgs e) => ViewModel.SoulExpanded = !ViewModel.SoulExpanded;
    private void OnToggleEditor(object sender, RoutedEventArgs e) => ViewModel.EditorExpanded = !ViewModel.EditorExpanded;
    private void OnToggleCreate(object sender, RoutedEventArgs e) => ViewModel.CreateExpanded = !ViewModel.CreateExpanded;
    private async void OnSaveConfig(object sender, RoutedEventArgs e) => await ViewModel.SaveConfigAsync();
    private async void OnCreateBot(object sender, RoutedEventArgs e) => await ViewModel.CreateBotAsync();

    private async void OnCronAction(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: BotCronJob job }) await ViewModel.ToggleCronAsync(job);
    }
}
