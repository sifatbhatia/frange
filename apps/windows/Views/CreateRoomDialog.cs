using Hermes.Models;
using Hermes.Services;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Hermes.Views;

/// <summary>The quiet create-room sheet: live seatable profiles, 2–6 members, and routing saved after create.</summary>
public static class CreateRoomDialog
{
    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];
    private static FontFamily Mono => new("Cascadia Mono");

    private static TextBlock Header(string text) => new()
    {
        Text = text,
        FontFamily = Mono,
        FontSize = 11,
        Foreground = Res("HermesTextFaint"),
    };

    public static async Task<RoomSummary?> CreateAsync(XamlRoot root, RoomsService rooms, IReadOnlyList<string> seatableProfiles)
    {
        RoomSummary? picked = null;
        RoomSummary? createdButUnconfigured = null;
        var selected = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var style = "hangout";
        var routing = "auto";
        string? leadProfile = null;
        var busy = false;

        var name = new TextBox { PlaceholderText = "Room name" };
        var membersPanel = new StackPanel { Spacing = 2 };
        var count = new TextBlock { FontSize = 13, Foreground = Res("HermesTextFaint"), Text = "0 selected · choose 2 to 6" };
        var leadPanel = new StackPanel { Spacing = 2 };
        var leadSection = new StackPanel { Spacing = 6, Visibility = Visibility.Collapsed };
        var error = new TextBlock { FontSize = 13, Foreground = Res("HermesError"), TextWrapping = TextWrapping.Wrap, Visibility = Visibility.Collapsed };
        var spinner = new BlocksSpinner { Size = 14, Visibility = Visibility.Collapsed, VerticalAlignment = VerticalAlignment.Center };
        var create = new Button
        {
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            Content = new TextBlock { Text = "Create room", FontSize = 15, Foreground = Res("HermesLink") },
            IsEnabled = false,
        };
        var openCreated = new Button
        {
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            Content = new TextBlock { Text = "Open the created room", FontSize = 15, Foreground = Res("HermesLink") },
            Visibility = Visibility.Collapsed,
        };

        var hangout = new RadioButton { Content = "hangout", GroupName = "Style", IsChecked = true, Foreground = Res("HermesText") };
        var team = new RadioButton { Content = "team", GroupName = "Style", Foreground = Res("HermesText") };
        var styles = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 16, Children = { hangout, team } };

        var everyone = new RadioButton { Content = "everyone", GroupName = "Routing", Foreground = Res("HermesText") };
        var lead = new RadioButton { Content = "lead", GroupName = "Routing", Foreground = Res("HermesText") };
        var auto = new RadioButton { Content = "auto", GroupName = "Routing", IsChecked = true, Foreground = Res("HermesText") };
        var modes = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 16, Children = { everyone, lead, auto } };

        bool Ready() => name.Text.Trim().Length > 0 && selected.Count is >= 2 and <= 6 && (routing != "lead" || leadProfile is not null);

        void RefreshLead()
        {
            leadPanel.Children.Clear();
            foreach (var profile in seatableProfiles.Where(selected.Contains))
            {
                var choice = new RadioButton
                {
                    Content = profile,
                    IsChecked = profile == leadProfile,
                    Foreground = Res("HermesText"),
                    FontSize = 14,
                };
                var captured = profile;
                choice.Checked += (_, _) => leadProfile = captured;
                leadPanel.Children.Add(choice);
            }
        }

        void RefreshState()
        {
            count.Text = $"{selected.Count} selected · choose 2 to 6";
            count.Foreground = Res(selected.Count is >= 2 and <= 6 ? "HermesTextDim" : "HermesTextFaint");
            if (routing == "lead" && (leadProfile is null || !selected.Contains(leadProfile))) leadProfile = selected.FirstOrDefault();
            RefreshLead();
            create.IsEnabled = Ready() && !busy;
        }

        foreach (var profile in seatableProfiles)
        {
            var box = new CheckBox { Content = profile, Foreground = Res("HermesText"), IsEnabled = profile.Length > 0 };
            box.Checked += (_, _) =>
            {
                if (selected.Count >= 6)
                {
                    box.IsChecked = false;
                    return;
                }
                selected.Add(profile);
                RefreshState();
            };
            box.Unchecked += (_, _) =>
            {
                selected.Remove(profile);
                RefreshState();
            };
            membersPanel.Children.Add(box);
        }

        void Mode(string mode)
        {
            routing = mode;
            leadSection.Visibility = mode == "lead" ? Visibility.Visible : Visibility.Collapsed;
            if (mode == "lead" && leadProfile is null) leadProfile = selected.FirstOrDefault();
            RefreshState();
        }
        hangout.Checked += (_, _) => { style = "hangout"; auto.IsChecked = true; };
        team.Checked += (_, _) => { style = "team"; everyone.IsChecked = true; };
        everyone.Checked += (_, _) => Mode("everyone");
        lead.Checked += (_, _) => Mode("lead");
        auto.Checked += (_, _) => Mode("auto");

        var content = new StackPanel
        {
            Width = 460,
            Spacing = 13,
            Children =
            {
                name,
                Header("MEMBERS"),
                new ScrollViewer { MaxHeight = 220, Content = membersPanel },
                count,
                Header("STYLE"),
                styles,
                Header("ROUTING"),
                modes,
                leadSection,
                error,
                openCreated,
                new StackPanel
                {
                    Orientation = Orientation.Horizontal,
                    Spacing = 14,
                    Children = { spinner, create },
                },
            },
        };
        leadSection.Children.Add(Header("LEAD"));
        leadSection.Children.Add(leadPanel);

        var dialog = new ContentDialog
        {
            XamlRoot = root,
            Title = "New room",
            CloseButtonText = "Close",
            DefaultButton = ContentDialogButton.None,
            Background = Res("HermesRaised"),
            Content = new ScrollViewer { Content = content, MaxHeight = 620 },
        };

        openCreated.Click += (_, _) =>
        {
            picked = createdButUnconfigured;
            dialog.Hide();
        };

        create.Click += async (_, _) =>
        {
            if (!Ready() || busy) return;
            busy = true;
            error.Visibility = Visibility.Collapsed;
            openCreated.Visibility = Visibility.Collapsed;
            spinner.Visibility = Visibility.Visible;
            create.IsEnabled = false;
            try
            {
                var response = await rooms.CreateAsync(name.Text.Trim(), selected.Select(profile => new RoomMemberSpec(profile)).ToArray());
                var room = response.Room ?? throw new InvalidOperationException("The bridge did not return the created room.");
                var isHangout = style == "hangout";
                if (routing != "everyone" || isHangout)
                {
                    try
                    {
                        var leadMemberId = routing == "lead" && leadProfile is not null
                            ? room.Members?.FirstOrDefault(member =>
                                string.Equals(member.Profile, leadProfile, StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(member.Handle, leadProfile, StringComparison.OrdinalIgnoreCase))?.MemberId ?? leadProfile
                            : null;
                        await rooms.SetContextAsync(
                            room.StableId,
                            purpose: isHangout ? "Casual friend group chat — short human texts, lurk often, no assistant mode" : "",
                            notes: isHangout ? "Reply like a real person in a group chat. Never end messages by @mentioning someone just to pass the turn. Return (pass) when you have nothing to add." : "",
                            routing: routing,
                            leadMemberId: leadMemberId);
                    }
                    catch (Exception contextError)
                    {
                        createdButUnconfigured = room;
                        error.Text = $"The room was created, but its routing could not be saved: {Errors.Friendly(contextError, rooms.Bridge)}";
                        error.Visibility = Visibility.Visible;
                        openCreated.Visibility = Visibility.Visible;
                        create.Visibility = Visibility.Collapsed;
                        return;
                    }
                }
                picked = room;
                dialog.Hide();
            }
            catch (Exception createError)
            {
                error.Text = Errors.Friendly(createError, rooms.Bridge);
                error.Visibility = Visibility.Visible;
            }
            finally
            {
                busy = false;
                spinner.Visibility = Visibility.Collapsed;
                RefreshState();
            }
        };

        RefreshState();
        await dialog.ShowAsync();
        return picked;
    }
}
