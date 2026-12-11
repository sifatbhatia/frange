import AVFoundation
import Foundation
import Observation
#if os(iOS)
import UIKit
#endif

@MainActor @Observable
final class SettingsModel {
    enum Sound: String {
        case send, receive, done, error, newchat, model, steer, stop, copy, bot, connected, lost, attention
    }

    var sounds = UserDefaults.standard.object(forKey: "frangeSounds") as? Bool ?? true {
        didSet { UserDefaults.standard.set(sounds, forKey: "frangeSounds") }
    }

    var experimentalUI = UserDefaults.standard.bool(forKey: "frangeExperimentalUI") {
        didSet { UserDefaults.standard.set(experimentalUI, forKey: "frangeExperimentalUI") }
    }

    @ObservationIgnored private var players: [Sound: AVAudioPlayer] = [:]

    init() {
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.ambient)
        #endif
    }

    func play(_ sound: Sound, volume: Float = 0.3) {
        guard sounds else { return }
        if players[sound] == nil, let url = Bundle.main.url(forResource: sound.rawValue, withExtension: "wav") {
            players[sound] = try? AVAudioPlayer(contentsOf: url)
        }
        guard let player = players[sound] else { return }
        player.currentTime = 0
        player.volume = volume
        player.play()
    }

    static func haptic() {
        #if os(iOS)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        #endif
    }
}
