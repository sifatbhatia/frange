using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.Storage;

namespace Hermes.Services;

/// <summary>
/// A family of short, quiet sounds rendered with earshot (scripts/make-sounds.sh): send, the first words arriving,
/// a reply finishing, an error, a new chat, a model chosen, a steer, stop, copy, a bot opening, the bridge
/// connecting or going away, and a bell when Hermes needs an answer.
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

    public static void Play(string name, double volume = Volume)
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
            player.Volume = volume;
            player.PlaybackSession.Position = TimeSpan.Zero;
            player.Play();
        }
        catch
        {
            // A missing sound must never break the chat.
        }
    }
}
