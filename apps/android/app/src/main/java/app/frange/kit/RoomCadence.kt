package app.frange.kit

/** One truthful typing row at the tail of a room transcript, backed by live presence or the reveal queue head. */
data class RoomTypingIndicator(
    val key: String,
    val memberId: String,
    val displayName: String,
    val colorIndex: Int?,
    val label: String,
)

/**
 * Presentation-only human-cadence controller for group rooms:
 *  - Initial open and scrollback history (`seq <= openWatermarkSeq`) render instantly.
 *  - Non-member rows (user messages, system notices, round dividers, approvals) render instantly.
 *  - Live committed member replies (`seq > openWatermarkSeq`) are serialized through a FIFO queue
 *    in strict `seq` order with a short length-scaled stagger (350ms..1800ms), or 0ms when
 *    reduced-motion is enabled.
 *  - Typing indicators combine live `groups.state` working presence with the head of the reveal queue.
 */
class RoomCadenceQueue(private val reducedMotion: Boolean = false) {
    var openWatermarkSeq: Long = 0L
        private set

    private val revealedKeys = mutableSetOf<String>()
    private val pending = ArrayDeque<QueuedRow>()
    private val pendingKeys = mutableSetOf<String>()

    private data class QueuedRow(val key: String, val row: RoomTranscriptRow)

    val hasPending: Boolean get() = pending.isNotEmpty()
    val pendingCount: Int get() = pending.size

    fun markInitialOpen(entries: List<Pair<String, RoomTranscriptRow>>) {
        pending.clear()
        pendingKeys.clear()
        revealedKeys.clear()
        var maxSeq = 0L
        for ((key, row) in entries) {
            revealedKeys.add(key)
            val s = row.seq ?: 0L
            if (s > maxSeq) maxSeq = s
        }
        openWatermarkSeq = maxSeq
    }

    fun ingestHistory(entries: List<Pair<String, RoomTranscriptRow>>) {
        for ((key, _) in entries) {
            revealedKeys.add(key)
        }
    }

    /** Returns true if any new row was enqueued for staggered reveal. */
    fun ingestLive(entries: List<Pair<String, RoomTranscriptRow>>): Boolean {
        var enqueued = false
        val ordered = entries.sortedBy { it.second.seq ?: Long.MAX_VALUE }
        for ((key, row) in ordered) {
            if (key in revealedKeys || key in pendingKeys) continue
            val isMemberReply = row.role == "assistant" && !isApproval(row)
            val isLiveTail = (row.seq ?: 0L) > openWatermarkSeq
            if (reducedMotion || !isMemberReply || !isLiveTail) {
                revealedKeys.add(key)
            } else {
                pending.addLast(QueuedRow(key, row))
                pendingKeys.add(key)
                enqueued = true
            }
        }
        return enqueued
    }

    fun isHidden(key: String): Boolean = key in pendingKeys

    fun nextDelayMs(): Long {
        val head = pending.firstOrNull() ?: return 0L
        if (reducedMotion) return 0L
        val len = head.row.content?.length ?: 0
        return (BASE_DELAY_MS + len * MS_PER_CHAR).coerceIn(MIN_DELAY_MS, MAX_DELAY_MS)
    }

    fun revealNext(): RoomTranscriptRow? {
        val head = pending.removeFirstOrNull() ?: return null
        pendingKeys.remove(head.key)
        revealedKeys.add(head.key)
        return head.row
    }

    fun typingIndicators(presence: List<RoomPresenceEntry>): List<RoomTypingIndicator> {
        val out = mutableListOf<RoomTypingIndicator>()
        val seenMembers = mutableSetOf<String>()

        // 1. Head of the reveal queue: typing precedes reveal and morphs into the message.
        pending.firstOrNull()?.row?.let { row ->
            val memberId = row.speaker?.memberId ?: row.speaker?.handle ?: row.id ?: "member"
            val name = row.speaker?.displayName ?: row.speaker?.handle ?: memberId
            if (seenMembers.add(memberId)) {
                out.add(
                    RoomTypingIndicator(
                        key = "typing:$memberId",
                        memberId = memberId,
                        displayName = name,
                        colorIndex = row.speaker?.colorIndex,
                        label = "$name is typing…",
                    )
                )
            }
        }

        // 2. Live working presence from groups.state (truthful; cleared when member passes/settles).
        for (entry in presence) {
            val status = entry.status?.lowercase().orEmpty()
            if (status != "running" && status != "queued") continue
            val memberId = entry.memberId?.takeIf { it.isNotBlank() } ?: entry.speaker?.memberId ?: continue
            if (!seenMembers.add(memberId)) continue
            val name = entry.speaker?.displayName ?: entry.speaker?.handle ?: memberId
            val tool = entry.tool?.takeIf { it.isNotBlank() }
            val label = if (tool != null) "$name is typing · $tool…" else "$name is typing…"
            out.add(
                RoomTypingIndicator(
                    key = "typing:$memberId",
                    memberId = memberId,
                    displayName = name,
                    colorIndex = entry.speaker?.colorIndex,
                    label = label,
                )
            )
        }
        return out
    }

    private fun isApproval(row: RoomTranscriptRow): Boolean =
        row.id?.startsWith("approval-") == true ||
            row.toolCalls.orEmpty().any { it.function?.name == "hermes_prompt_approval" }

    companion object {
        const val BASE_DELAY_MS = 350L
        const val MIN_DELAY_MS = 350L
        const val MAX_DELAY_MS = 1800L
        const val MS_PER_CHAR = 3L

        private val MENTION_RE = Regex("@([A-Za-z0-9][A-Za-z0-9._:-]*)")

        /** Mirrors gateway `resolve_mentions` so the composer tells the user who Round 0 will address. */
        fun addressingLabel(
            draft: String,
            members: List<RoomMember>,
            routing: String?,
            leadMemberId: String?,
        ): String {
            val byHandle = members.mapNotNull { m ->
                val h = m.handle?.takeIf { it.isNotBlank() } ?: m.profile?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                h.lowercase() to h
            }.toMap()
            var everyone = false
            val mentioned = linkedSetOf<String>()
            for (match in MENTION_RE.findAll(draft)) {
                val h = match.groupValues[1].lowercase()
                if (h == "all" || h == "everyone") {
                    everyone = true
                } else {
                    byHandle[h]?.let { mentioned.add(it) }
                }
            }
            if (everyone) return "→ everyone (${members.size})"
            if (mentioned.isNotEmpty()) return "→ " + mentioned.joinToString(", ") { "@$it" }
            if (routing == "auto") return "→ auto"
            if (routing == "lead") {
                val lead = members.firstOrNull { it.memberId == leadMemberId }
                val leadHandle = lead?.handle ?: lead?.profile ?: leadMemberId
                if (!leadHandle.isNullOrBlank()) return "→ lead (@$leadHandle)"
            }
            return "→ everyone (${members.size})"
        }
    }
}
