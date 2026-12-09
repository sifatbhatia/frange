import Foundation
import FrangeKit

/// Reads bot presence without inventing a second control channel: the bridge registry tells us which
/// profile-owned thread is safe to resume, and `session.resume` answers running / queued / unanswered state.
/// Bots with no known canonical thread are `.unknown` rather than guessed idle.
struct BotPresenceService: Sendable {
    let client: BridgeClient

    func readMany(_ targets: [BotPresenceTarget], allowColdOpen: Bool = true) async -> [String: BotPresenceState] {
        guard !targets.isEmpty else { return [:] }
        guard let threadsResponse = try? await client.threads() else {
            return Dictionary(uniqueKeysWithValues: targets.map { ($0.profile, .unknown) })
        }
        let refs = BotDetailParser.parseThreadReferences(threadsResponse.threads ?? [])
        var results: [String: BotPresenceState] = [:]

        // Cap concurrent resumes at 3 (or 2 for background sidebar sweeps) so first paint never seizes every profile authority at once.
        let concurrency = allowColdOpen ? 3 : 2
        await withTaskGroup(of: (String, BotPresenceState).self) { group in
            var iterator = targets.makeIterator()
            for _ in 0..<min(concurrency, targets.count) {
                if let target = iterator.next() {
                    let access = BotDetailParser.selectPresenceAccess(profile: target.profile, canonicalId: target.canonicalId, threads: refs)
                    group.addTask { (target.profile, await readOne(target, access: access, allowColdOpen: allowColdOpen)) }
                }
            }
            while let (profile, state) = await group.next() {
                results[profile] = state
                if let target = iterator.next() {
                    let access = BotDetailParser.selectPresenceAccess(profile: target.profile, canonicalId: target.canonicalId, threads: refs)
                    group.addTask { (target.profile, await readOne(target, access: access, allowColdOpen: allowColdOpen)) }
                }
            }
        }
        return results
    }

    func readOne(_ target: BotPresenceTarget) async -> BotPresenceState {
        let map = await readMany([target], allowColdOpen: true)
        return map[target.profile] ?? .unknown
    }

    private func readOne(_ target: BotPresenceTarget, access: BotPresenceAccess, allowColdOpen: Bool) async -> BotPresenceState {
        guard access.kind != .unavailable, let initialThreadId = access.threadId, !initialThreadId.isEmpty else {
            return .unknown
        }
        if !allowColdOpen && (access.kind != .directThread || !access.profileConnected) {
            return .unknown
        }
        var threadId = initialThreadId
        if access.kind == .openBotFirst {
            guard allowColdOpen, let opened = await openKnownCanonical(target.profile) else { return .unknown }
            threadId = opened
        }
        if let state = await resumePresence(threadId, timeoutMs: allowColdOpen ? 60_000 : 10_000) {
            return state
        }
        if allowColdOpen, access.kind != .openBotFirst, let cid = target.canonicalId, !cid.isEmpty {
            if let opened = await openKnownCanonical(target.profile),
               let retried = await resumePresence(opened, timeoutMs: 60_000) {
                return retried
            }
        }
        return .unknown
    }

    private func openKnownCanonical(_ profile: String) async -> String? {
        try? await client.openBot(profile: profile, statusOnly: true).threadId
    }

    private func resumePresence(_ threadId: String, timeoutMs: Int = 60_000) async -> BotPresenceState? {
        let result: JSONValue? = try? await client.rpc(
            "session.resume",
            params: ["omit_messages": .bool(true)],
            threadId: threadId,
            timeoutMs: timeoutMs
        )
        return result.map(BotDetailParser.presenceFromResume)
    }
}
