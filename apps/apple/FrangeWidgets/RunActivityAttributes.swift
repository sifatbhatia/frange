#if os(iOS)
import ActivityKit
import Foundation

struct RunActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        enum Phase: String, Codable, Hashable { case thinking, replying, tool, approval, question, done, failed, stopped }
        var phase: Phase
        var detail: String?
        var title: String
        var endedAt: Date?
    }

    let startedAt: Date
    let agent: String?
    let experimentalUI: Bool?
    let threadID: String?
    let selection: String?
}
#endif
