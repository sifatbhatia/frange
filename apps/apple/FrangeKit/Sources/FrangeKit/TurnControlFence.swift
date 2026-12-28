import Foundation

/// Pure state guard for stop / redirect operations across awaits (thread, destination identity, run generation).
public struct TurnControlFence: Equatable, Sendable {
    public let threadID: String
    public let destinationKey: String?
    public let finishedRuns: Int

    public init(threadID: String, destinationKey: String?, finishedRuns: Int) {
        self.threadID = threadID
        self.destinationKey = destinationKey
        self.finishedRuns = finishedRuns
    }

    /// True only when an authoritative online idle status matches the originating thread,
    /// non-nil destination identity, and run generation.
    public func allowsReplacement(
        currentThreadID: String,
        currentDestinationKey: String?,
        currentFinishedRuns: Int,
        offlineFallback: Bool,
        running: Bool
    ) -> Bool {
        guard let originDest = destinationKey,
              !originDest.isEmpty,
              currentThreadID == threadID,
              currentDestinationKey == originDest,
              currentFinishedRuns == finishedRuns,
              !offlineFallback,
              !running else {
            return false
        }
        return true
    }
}
