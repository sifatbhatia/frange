using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.Storage;

namespace Hermes.Services;

/// <summary>
/// Three quiet sounds, rendered with earshot (see apps/windows/Assets/Sounds): a tick on send,
/// a chime when a reply finishes while you are in another window, and a bell when Hermes needs an answer.
/// </summary>
public static class Sounds
{
    private const string SettingKey = "SoundsEnabled";
    private const double Volume = 0.3;

    private static readonly Dictionary<string, MediaPlayer> Players = [];

    public static bool Enabled
    {
        get => ApplicationData.Current.LocalSettings.Values[SettingKey] is not bool off || off;
        set => ApplicationData.Current.LocalSettings.Values[SettingKey] = value;
    }

    public static void Play(string name)
    {
        if (!Enabled) return;
        try
        {
            if (!Players.TryGetValue(name, out var player))
            {
                player = new MediaPlayer
                {
                    Volume = Volume,
                    AudioCategory = MediaPlayerAudioCategory.GameEffects,
                    Source = MediaSource.CreateFromUri(new Uri($"ms-appx:///Assets/Sounds/{name}.wav")),
                };
                Players[name] = player;
            }
            player.PlaybackSession.Position = TimeSpan.Zero;
            player.Play();
        }
        catch
        {
            // A missing sound must never break the chat.
        }
    }
}
