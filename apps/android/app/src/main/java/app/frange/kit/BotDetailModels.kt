package app.frange.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull

/** Per-bot state the apps can prove. Unknown is explicit: idle is a positive answer, not a lack of data. */
enum class BotPresenceState {
    None,
    Unknown,
    Idle,
    Working,
    NeedsAnswer,
}

data class BotSkillEntry(val name: String, val enabled: Boolean) {
    val stateText: String get() = if (enabled) "enabled" else "disabled"
}

data class BotToolsetEntry(
    val name: String,
    val label: String,
    val description: String,
    val toolCount: Int,
    val enabled: Boolean,
) {
    val title: String get() = if (label.isBlank() || label == name) name else label
    val detail: String get() = "$name  ·  $toolCount tool${if (toolCount == 1) "" else "s"}  ·  ${if (enabled) "enabled" else "disabled"}"
    val hasDescription: Boolean get() = description.isNotEmpty() && description != name
}

data class BotMcpServerEntry(
    val name: String,
    val enabled: Boolean,
    val transport: String,
) {
    val detail: String get() = "${transport.ifBlank { "transport unknown" }}  ·  ${if (enabled) "enabled" else "disabled"}"
}

data class BotCronJob(
    val id: String = "",
    val name: String = "",
    val schedule: String = "",
    val nextRunAt: String? = null,
    val lastStatus: String? = null,
    val lastRunAt: String? = null,
    val enabled: Boolean? = null,
    val state: String? = null,
    val promptPreview: String? = null,
) {
    val title: String get() = name.ifBlank { id }
    val paused: Boolean get() = enabled == false || state.equals("paused", ignoreCase = true)
    val actionLabel: String get() = if (paused) "resume" else "pause"
    val detail: String
        get() = buildList {
            if (schedule.isNotBlank()) add(schedule)
            add(if (paused) "paused" else if (!nextRunAt.isNullOrBlank()) "next $nextRunAt" else "enabled")
            if (!lastStatus.isNullOrBlank()) add("last $lastStatus")
        }.joinToString("  ·  ")
}

data class BotProfileDetail(
    val name: String = "",
    val description: String = "",
    val soul: String = "",
    val modelProvider: String? = null,
    val modelDefault: String? = null,
    val toolsetsPinned: Boolean = false,
    val skills: List<BotSkillEntry> = emptyList(),
    val toolsets: List<BotToolsetEntry> = emptyList(),
    val mcpServers: List<BotMcpServerEntry> = emptyList(),
)

data class BotThreadReference(
    val threadId: String,
    val sessionId: String = "",
    val profile: String? = null,
    val createdAt: Double = 0.0,
    val profileConnected: Boolean = true,
)

enum class BotPresenceAccessKind {
    Unavailable,
    DirectThread,
    OpenBotFirst,
}

data class BotPresenceAccess(
    val kind: BotPresenceAccessKind,
    val threadId: String? = null,
    val profileConnected: Boolean = true,
) {
    companion object {
        val Unavailable = BotPresenceAccess(BotPresenceAccessKind.Unavailable)
    }
}

data class BotPresenceTarget(val profile: String, val canonicalId: String?)

object BotDetailParser {
    private fun JsonElement?.asObj(): JsonObject? = this as? JsonObject
    private fun JsonElement?.asArr(): JsonArray? = this as? JsonArray
    private fun JsonElement?.asStr(): String = (this as? JsonPrimitive)?.contentOrNull.orEmpty()
    private fun JsonElement?.asStrOrNull(): String? = (this as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
    private fun JsonElement?.asBool(fallback: Boolean = false): Boolean =
        (this as? JsonPrimitive)?.booleanOrNull ?: fallback
    private fun JsonElement?.asInt(): Int = (this as? JsonPrimitive)?.intOrNull ?: 0
    private fun JsonElement?.asDouble(): Double = (this as? JsonPrimitive)?.doubleOrNull ?: 0.0

    fun parseProfile(result: JsonElement?): BotProfileDetail {
        val obj = result.asObj() ?: return BotProfileDetail()
        val model = obj["model"].asObj()
        return BotProfileDetail(
            name = obj["name"].asStr(),
            description = obj["description"].asStr(),
            soul = obj["soul"].asStr(),
            modelProvider = model?.get("provider").asStrOrNull(),
            modelDefault = model?.get("default").asStrOrNull(),
            toolsetsPinned = obj["toolsets_pinned"].asBool(false),
            skills = obj["skills"].asArr().orEmpty().mapNotNull { el ->
                val row = el.asObj() ?: return@mapNotNull null
                val name = row["name"].asStr()
                if (name.isEmpty()) null else BotSkillEntry(name, row["enabled"].asBool(true))
            },
            toolsets = obj["toolsets"].asArr().orEmpty().mapNotNull { el ->
                val row = el.asObj() ?: return@mapNotNull null
                val name = row["name"].asStr()
                if (name.isEmpty()) null else BotToolsetEntry(
                    name = name,
                    label = row["label"].asStr(),
                    description = row["description"].asStr(),
                    toolCount = row["tool_count"].asInt(),
                    enabled = row["enabled"].asBool(true),
                )
            },
            mcpServers = obj["mcp_servers"].asArr().orEmpty().mapNotNull { el ->
                val row = el.asObj() ?: return@mapNotNull null
                val name = row["name"].asStr()
                if (name.isEmpty()) null else BotMcpServerEntry(
                    name = name,
                    enabled = row["enabled"].asBool(true),
                    transport = row["transport"].asStr(),
                )
            },
        )
    }

    fun parseCronJobs(result: JsonElement?): List<BotCronJob> {
        val obj = result.asObj() ?: return emptyList()
        return obj["jobs"].asArr().orEmpty().mapNotNull { el ->
            val row = el.asObj() ?: return@mapNotNull null
            val job = BotCronJob(
                id = row["job_id"].asStr(),
                name = row["name"].asStr(),
                schedule = row["schedule"].asStr(),
                nextRunAt = row["next_run_at"].asStrOrNull(),
                lastRunAt = row["last_run_at"].asStrOrNull(),
                lastStatus = row["last_status"].asStrOrNull(),
                enabled = (row["enabled"] as? JsonPrimitive)?.booleanOrNull,
                state = row["state"].asStrOrNull(),
                promptPreview = row["prompt_preview"].asStrOrNull(),
            )
            if (job.id.isNotEmpty() || job.name.isNotEmpty()) job else null
        }
    }

    fun cronScoped(result: JsonElement?): String? = result.asObj()?.get("scoped").asStrOrNull()

    fun presenceFromResume(result: JsonElement?): BotPresenceState {
        val obj = result.asObj() ?: return BotPresenceState.Unknown
        fun count(el: JsonElement?): Int = when (el) {
            null -> 0
            is JsonArray -> el.size
            is JsonPrimitive -> if (el.contentOrNull.isNullOrEmpty() || el.contentOrNull == "null") 0 else 1
            else -> 1
        }
        if (count(obj["prompts"]) > 0 || count(obj["open_requests"]) > 0 || (obj["pending_connection"] != null && obj["pending_connection"].toString() != "null")) {
            return BotPresenceState.NeedsAnswer
        }
        val running = obj["running"].asBool(false) || obj["info"].asObj()?.get("running").asBool(false)
        val admitted = obj["pending"].asArr().orEmpty().any { row ->
            val status = row.asObj()?.get("status").asStrOrNull()
            status == "queued" || status == "started"
        }
        return if (running || admitted) BotPresenceState.Working else BotPresenceState.Idle
    }

    fun parseThreadReferences(records: List<ThreadRecord>): List<BotThreadReference> =
        records.mapNotNull { r ->
            val tid = r.threadId?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            BotThreadReference(
                threadId = tid,
                sessionId = r.sessionId.orEmpty(),
                profile = r.profile,
                createdAt = r.createdAt ?: 0.0,
                profileConnected = r.profileConnected ?: true,
            )
        }

    fun selectPresenceAccess(
        profile: String,
        canonicalId: String?,
        threads: List<BotThreadReference>,
    ): BotPresenceAccess {
        if (!canonicalId.isNullOrBlank()) {
            val exact = threads.firstOrNull { it.threadId == canonicalId || it.sessionId == canonicalId }
            if (exact != null) return BotPresenceAccess(BotPresenceAccessKind.DirectThread, exact.threadId, exact.profileConnected)
        }
        if (!profile.equals("default", ignoreCase = true)) {
            val owned = threads
                .filter { it.profile.equals(profile, ignoreCase = true) }
                .maxByOrNull { it.createdAt }
            if (owned != null) return BotPresenceAccess(BotPresenceAccessKind.DirectThread, owned.threadId, owned.profileConnected)
        }
        return if (canonicalId.isNullOrBlank()) {
            BotPresenceAccess.Unavailable
        } else {
            BotPresenceAccess(BotPresenceAccessKind.OpenBotFirst, canonicalId)
        }
    }

    fun presenceLabel(state: BotPresenceState): String = when (state) {
        BotPresenceState.Working -> "working"
        BotPresenceState.NeedsAnswer -> "needs answer"
        BotPresenceState.Idle -> "idle"
        BotPresenceState.Unknown -> "presence unknown"
        BotPresenceState.None -> ""
    }
}
