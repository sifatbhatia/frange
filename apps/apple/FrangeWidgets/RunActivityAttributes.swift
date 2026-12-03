#if os(iOS)
import ActivityKit
import Foundation

struct RunActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let status: String
    }

    let title: String
    let startedAt: Date
}
#endif
