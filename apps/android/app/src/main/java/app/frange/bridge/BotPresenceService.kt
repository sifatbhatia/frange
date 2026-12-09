package app.frange.bridge

import app.frange.kit.BotDetailParser
import app.frange.kit.BotPresenceAccess
import app.frange.kit.BotPresenceAccessKind
import app.frange.kit.BotPresenceState
import app.frange.kit.BotPresenceTarget
import app.frange.kit.jsonBool
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

/**
 * Reads bot presence without inventing a second control channel: the bridge registry tells us which
 * profile-owned thread is safe to resume, and `session.resume` answers running / queued / unanswered state.
 * Bots with no known canonical thread are Unknown rather than guessed idle.
 */
class BotPresenceService(private val client: BridgeClient) {
    suspend fun readMany(
        targets: List<BotPresenceTarget>,
        allowColdOpen: Boolean = true,
    ): Map<String, BotPresenceState> {
        if (targets.isEmpty()) return emptyMap()
        val threads = runCatching { client.threads().threads.orEmpty() }
            .getOrElse { return targets.associate { it.profile to BotPresenceState.Unknown } }

        val refs = BotDetailParser.parseThreadReferences(threads)
        val gate = Semaphore(if (allowColdOpen) 3 else 2)
        return coroutineScope {
            targets.map { target ->
                async {
                    val access = BotDetailParser.selectPresenceAccess(target.profile, target.canonicalId, refs)
                    if (!allowColdOpen && (access.kind != BotPresenceAccessKind.DirectThread || !access.profileConnected)) {
                        return@async target.profile to BotPresenceState.Unknown
                    }
                    gate.withPermit {
                        target.profile to readOne(target, access, allowColdOpen)
                    }
                }
            }.awaitAll().toMap()
        }
    }

    suspend fun readOne(target: BotPresenceTarget): BotPresenceState =
        readMany(listOf(target), allowColdOpen = true)[target.profile] ?: BotPresenceState.Unknown

    private suspend fun readOne(
        target: BotPresenceTarget,
        access: BotPresenceAccess,
        allowColdOpen: Boolean,
    ): BotPresenceState {
        if (access.kind == BotPresenceAccessKind.Unavailable || access.threadId.isNullOrBlank()) {
            return BotPresenceState.Unknown
        }
        var threadId = access.threadId
        if (access.kind == BotPresenceAccessKind.OpenBotFirst) {
            if (!allowColdOpen) return BotPresenceState.Unknown
            threadId = openKnownCanonical(target.profile) ?: return BotPresenceState.Unknown
        }

        resumePresence(threadId, if (allowColdOpen) 60_000 else 10_000)?.let { return it }

        if (allowColdOpen && access.kind != BotPresenceAccessKind.OpenBotFirst && !target.canonicalId.isNullOrBlank()) {
            val opened = openKnownCanonical(target.profile)
            if (opened != null) {
                resumePresence(opened, 60_000)?.let { return it }
            }
        }
        return BotPresenceState.Unknown
    }

    private suspend fun openKnownCanonical(profile: String): String? =
        runCatching { client.openBot(profile, statusOnly = true).threadId }.getOrNull()

    private suspend fun resumePresence(threadId: String, timeoutMs: Int = 60_000): BotPresenceState? =
        runCatching {
            val res = client.rpcResult(
                method = "session.resume",
                params = mapOf("omit_messages" to jsonBool(true)),
                threadId = threadId,
                timeoutMs = timeoutMs,
            )
            BotDetailParser.presenceFromResume(res)
        }.getOrNull()
}
