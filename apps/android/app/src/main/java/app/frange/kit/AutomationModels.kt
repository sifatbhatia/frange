package app.frange.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull

data class AutomationSourceStatus(
    val available: Boolean,
    val mode: String,
    val scoped: String? = null,
    val gatewayRunning: Boolean? = null,
    val error: String? = null,
)

data class KanbanBoardSummary(
    val slug: String,
    val name: String,
    val description: String = "",
    val archived: Boolean = false,
    val taskCount: Int = 0,
    val archivedCount: Int = 0,
    val error: String? = null,
)

data class KanbanTaskRunSummary(
    val id: Int,
    val profile: String? = null,
    val status: String = "",
    val outcome: String? = null,
    val startedAt: Long = 0L,
    val endedAt: Long? = null,
    val summary: String? = null,
    val error: String? = null,
) {
    val header: String get() = if (profile.isNullOrBlank()) "Run #$id · $status" else "Run #$id · $profile · $status"
    val detail: String get() = error?.takeIf { it.isNotBlank() } ?: summary?.takeIf { it.isNotBlank() } ?: outcome ?: "No summary recorded."
}

data class AutomationItem(
    val kind: String,
    val id: String,
    val title: String,
    val group: String,
    val needsAttention: Boolean = false,
    val jobId: String? = null,
    val enabled: Boolean = false,
    val state: String? = null,
    val schedule: String? = null,
    val repeat: String? = null,
    val deliver: String? = null,
    val nextRunAt: String? = null,
    val lastRunAt: String? = null,
    val lastStatus: String? = null,
    val lastError: String? = null,
    val promptPreview: String? = null,
    val skills: List<String> = emptyList(),
    val continuity: Boolean = false,
    val scopedProfile: String? = null,
    val boardSlug: String? = null,
    val boardName: String? = null,
    val taskId: String? = null,
    val kanbanStatus: String? = null,
    val assignee: String? = null,
    val priority: Int = 0,
    val consecutiveFailures: Int = 0,
    val lastFailureError: String? = null,
    val blockKind: String? = null,
    val parentIds: List<String> = emptyList(),
    val childIds: List<String> = emptyList(),
    val sessionId: String? = null,
) {
    val isCron: Boolean get() = kind.equals("cron", ignoreCase = true)
    val isKanban: Boolean get() = kind.equals("kanban", ignoreCase = true)
    val sourceBadge: String get() = if (isCron) "CRON" else if (boardName.isNullOrBlank()) "KANBAN" else "KANBAN · ${boardName.uppercase()}"
    val statusBadge: String get() = if (isCron) (if (enabled) "scheduled" else "paused") else (kanbanStatus ?: "todo")
    val toggleLabel: String get() = if (enabled) "Pause" else "Resume"

    val subtitle: String
        get() = if (isCron) {
            buildList {
                schedule?.takeIf { it.isNotBlank() }?.let { add(it) }
                deliver?.takeIf { it.isNotBlank() }?.let { add("deliver: $it") }
                if (!lastError.isNullOrBlank()) add("error: $lastError")
                else lastStatus?.takeIf { it.isNotBlank() }?.let { add("last: $it") }
            }.joinToString("  ·  ")
        } else {
            buildList {
                add(kanbanStatus ?: "todo")
                if (kanbanStatus.equals("scheduled", ignoreCase = true)) add("queued (no timer)")
                assignee?.takeIf { it.isNotBlank() }?.let { add("@$it") }
                if (parentIds.isNotEmpty()) add("${parentIds.size} parent(s)")
                if (childIds.isNotEmpty()) add("${childIds.size} child(ren)")
                lastFailureError?.takeIf { it.isNotBlank() }?.let { add("err: $it") }
            }.joinToString("  ·  ")
        }
}

data class KanbanTaskDetail(
    val base: AutomationItem,
    val body: String? = null,
    val result: String? = null,
    val createdBy: String? = null,
    val workspaceKind: String = "scratch",
    val branchName: String? = null,
    val modelOverride: String? = null,
    val providerOverride: String? = null,
    val skills: List<String> = emptyList(),
    val runs: List<KanbanTaskRunSummary> = emptyList(),
)

data class AutomationSnapshot(
    val items: List<AutomationItem>,
    val cronSource: AutomationSourceStatus,
    val kanbanSource: AutomationSourceStatus,
    val boards: List<KanbanBoardSummary>,
)

object AutomationParser {
    private fun JsonElement?.asObj(): JsonObject? = this as? JsonObject
    private fun JsonElement?.asArr(): JsonArray? = this as? JsonArray
    private fun JsonElement?.asStr(): String? = (this as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }
    private fun JsonElement?.asBool(): Boolean = (this as? JsonPrimitive)?.booleanOrNull ?: false
    private fun JsonElement?.asBoolOrNull(): Boolean? = (this as? JsonPrimitive)?.booleanOrNull
    private fun JsonElement?.asInt(): Int = (this as? JsonPrimitive)?.intOrNull ?: 0
    private fun JsonElement?.asLong(): Long = (this as? JsonPrimitive)?.longOrNull ?: 0L
    private fun JsonElement?.asLongOrNull(): Long? = (this as? JsonPrimitive)?.longOrNull
    private fun JsonElement?.asStrList(): List<String> = asArr().orEmpty().mapNotNull { it.asStr() }

    fun parseSnapshot(root: JsonElement?): AutomationSnapshot {
        val obj = root.asObj()
        val items = obj?.get("items").asArr().orEmpty().mapNotNull { parseItem(it.asObj()) }
        val sources = obj?.get("sources").asObj()
        val cronSource = parseSource(sources?.get("cron"), "gateway")
        val kanbanSource = parseSource(sources?.get("kanban"), "local-readonly")
        val boards = obj?.get("boards").asArr().orEmpty().mapNotNull { el ->
            val b = el.asObj() ?: return@mapNotNull null
            val slug = b["slug"].asStr().orEmpty()
            KanbanBoardSummary(
                slug = slug,
                name = b["name"].asStr() ?: slug,
                description = b["description"].asStr().orEmpty(),
                archived = b["archived"].asBool(),
                taskCount = b["taskCount"].asInt(),
                archivedCount = b["archivedCount"].asInt(),
                error = b["error"].asStr(),
            )
        }
        return AutomationSnapshot(items, cronSource, kanbanSource, boards)
    }

    fun parseKanbanTaskDetail(root: JsonElement?): KanbanTaskDetail? {
        val obj = root.asObj() ?: return null
        val base = parseItem(obj) ?: return null
        val runs = obj["runs"].asArr().orEmpty().mapNotNull { el ->
            val r = el.asObj() ?: return@mapNotNull null
            KanbanTaskRunSummary(
                id = r["id"].asInt(),
                profile = r["profile"].asStr(),
                status = r["status"].asStr().orEmpty(),
                outcome = r["outcome"].asStr(),
                startedAt = r["startedAt"].asLong(),
                endedAt = r["endedAt"].asLongOrNull(),
                summary = r["summary"].asStr(),
                error = r["error"].asStr(),
            )
        }
        return KanbanTaskDetail(
            base = base,
            body = obj["body"].asStr(),
            result = obj["result"].asStr(),
            createdBy = obj["createdBy"].asStr(),
            workspaceKind = obj["workspaceKind"].asStr() ?: "scratch",
            branchName = obj["branchName"].asStr(),
            modelOverride = obj["modelOverride"].asStr(),
            providerOverride = obj["providerOverride"].asStr(),
            skills = obj["skills"].asStrList(),
            runs = runs,
        )
    }

    fun filterByGroup(items: List<AutomationItem>, group: String): List<AutomationItem> {
        if (group.isBlank() || group.equals("all", ignoreCase = true)) return items
        if (group.equals("needs_you", ignoreCase = true)) {
            return items.filter { it.group.equals("needs_you", ignoreCase = true) || it.needsAttention }
        }
        return items.filter { it.group.equals(group, ignoreCase = true) }
    }

    fun buildSourceSummary(snapshot: AutomationSnapshot): String = buildList {
        if (snapshot.cronSource.available) {
            val scope = snapshot.cronSource.scoped?.takeIf { it.isNotBlank() }?.let { "profile $it" } ?: "launch-profile store"
            add("Cron: $scope")
        } else {
            add("Cron unavailable (${snapshot.cronSource.error ?: "unknown error"})")
        }
        if (snapshot.kanbanSource.available) {
            val archivedTotal = snapshot.boards.sumOf { it.archivedCount }
            val errBoards = snapshot.boards.count { !it.error.isNullOrBlank() }
            var kb = "Kanban (local read-only): ${snapshot.boards.size} board(s)"
            if (archivedTotal > 0) kb += ", $archivedTotal archived"
            if (errBoards > 0) kb += ", $errBoards unreadable"
            add(kb)
        } else {
            add("Kanban unavailable (${snapshot.kanbanSource.error ?: "local host only"})")
        }
    }.joinToString("  ·  ")

    private fun parseItem(obj: JsonObject?): AutomationItem? {
        if (obj == null) return null
        val kind = obj["kind"].asStr() ?: return null
        val id = obj["id"].asStr() ?: return null
        return AutomationItem(
            kind = kind,
            id = id,
            title = obj["title"].asStr() ?: id,
            group = obj["group"].asStr() ?: "paused",
            needsAttention = obj["needsAttention"].asBool(),
            jobId = cronJobId(obj),
            enabled = obj["enabled"].asBool(),
            state = obj["state"].asStr(),
            schedule = obj["schedule"].asStr(),
            repeat = obj["repeat"].asStr(),
            deliver = obj["deliver"].asStr(),
            nextRunAt = obj["nextRunAt"].asStr(),
            lastRunAt = obj["lastRunAt"].asStr(),
            lastStatus = obj["lastStatus"].asStr(),
            lastError = obj["lastError"].asStr(),
            promptPreview = obj["promptPreview"].asStr(),
            skills = obj["skills"].asStrList(),
            continuity = obj["continuity"].asBool(),
            scopedProfile = obj["scopedProfile"].asStr(),
            boardSlug = obj["boardSlug"].asStr(),
            boardName = obj["boardName"].asStr(),
            taskId = obj["taskId"].asStr(),
            kanbanStatus = obj["status"].asStr(),
            assignee = obj["assignee"].asStr(),
            priority = obj["priority"].asInt(),
            consecutiveFailures = obj["consecutiveFailures"].asInt(),
            lastFailureError = obj["lastFailureError"].asStr(),
            blockKind = obj["blockKind"].asStr(),
            parentIds = obj["parentIds"].asStrList(),
            childIds = obj["childIds"].asStrList(),
            sessionId = obj["sessionId"].asStr(),
        )
    }

    /** Accept the unified field plus native/gateway aliases without treating a display name as an id. */
    private fun cronJobId(obj: JsonObject): String? {
        obj["jobId"].asStr()?.let { return it }
        obj["job_id"].asStr()?.let { return it }
        (obj["raw"] as? JsonObject)?.let { raw ->
            raw["job_id"].asStr()?.let { return it }
            raw["id"].asStr()?.let { return it }
        }
        return obj["id"].asStr()?.takeIf { it.startsWith("cron:") }?.removePrefix("cron:")
    }

    private fun parseSource(el: JsonElement?, defaultMode: String): AutomationSourceStatus {
        val obj = el.asObj()
        return AutomationSourceStatus(
            available = obj?.get("available").asBool(),
            mode = obj?.get("mode").asStr() ?: defaultMode,
            scoped = obj?.get("scoped").asStr(),
            gatewayRunning = obj?.get("gatewayRunning").asBoolOrNull(),
            error = obj?.get("error").asStr(),
        )
    }
}
