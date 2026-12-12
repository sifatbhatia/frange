package app.frange.store

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.frange.bridge.BotPresenceService
import app.frange.bridge.BridgeClient
import app.frange.bridge.BridgeFailure
import app.frange.kit.AgentSummary
import app.frange.kit.AgentThread
import app.frange.kit.BotPresenceState
import app.frange.kit.BotPresenceTarget
import app.frange.kit.BotSummary
import app.frange.kit.ProjectSummary
import app.frange.kit.SessionSummary
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class SidebarModel(private val client: BridgeClient, private val scope: CoroutineScope) {
    private val searchState = mutableStateOf("")
    var search: String
        get() = searchState.value
        set(value) {
            if (searchState.value == value) return
            searchState.value = value
            scope.launch { searchSessions() }
        }
    var sessions by mutableStateOf<List<SessionSummary>>(emptyList())
        private set
    var bots by mutableStateOf<List<BotSummary>>(emptyList())
        private set
    var botPresence by mutableStateOf<Map<String, BotPresenceState>>(emptyMap())
        private set
    private val presenceService = BotPresenceService(client)
    var agents by mutableStateOf<List<AgentSummary>>(emptyList())
        private set
    var projects by mutableStateOf<List<ProjectSummary>>(emptyList())
        private set
    var agentThreads by mutableStateOf<List<AgentThread>>(emptyList())
        private set
    var cursor by mutableStateOf<String?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)

    private var searchVersion = UUID.randomUUID()
    private var loadedQuery: String? = null
    private var paged = false
    private var lastPresenceProbeMs = 0L

    fun initialLoad() {
        scope.launch { refreshCatalogue() }
        scope.launch { searchSessions(debounce = false) }
    }

    suspend fun searchSessions(debounce: Boolean = true) {
        val version = UUID.randomUUID()
        searchVersion = version
        loading = true
        try {
            if (debounce) delay(250)
            val query = search.trim()
            val page = client.sessions(query)
            if (searchVersion != version) return
            val first = page.sessions.orEmpty()
            sessions = if (loadedQuery == query && paged) unique(first + sessions) else {
                cursor = page.nextCursor
                paged = false
                unique(first)
            }
            loadedQuery = query
            error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (searchVersion == version) error = BridgeFailure.friendly(e, client.host)
        } finally {
            if (searchVersion == version) loading = false
        }
    }

    suspend fun loadMore() {
        val currentCursor = cursor
        val query = loadedQuery
        if (loading || currentCursor == null || query == null) return
        val version = searchVersion
        loading = true
        try {
            val page = client.sessions(query, currentCursor)
            if (searchVersion != version) return
            sessions = unique(sessions + page.sessions.orEmpty())
            cursor = if (page.nextCursor == currentCursor) null else page.nextCursor
            paged = true
            error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (searchVersion == version) error = BridgeFailure.friendly(e, client.host)
        } finally {
            if (searchVersion == version) loading = false
        }
    }

    suspend fun refreshCatalogue() = coroutineScope {
        val botsDeferred = async { runCatching { client.bots() }.getOrNull() }
        val agentsDeferred = async { runCatching { client.agents() }.getOrNull() }
        val threadsDeferred = async { runCatching { client.agentThreads() }.getOrNull() }
        botsDeferred.await()?.let {
            bots = it.bots.orEmpty()
            scope.launch { refreshBotPresence() }
        }
        agentsDeferred.await()?.let {
            agents = it.agents.orEmpty()
            projects = it.projects.orEmpty()
        }
        threadsDeferred.await()?.let { agentThreads = it.threads.orEmpty() }
    }

    suspend fun deleteSession(id: String): Boolean {
        return try {
            client.deleteSession(id)
            sessions = sessions.filter { it.id != id }
            agentThreads = agentThreads.filter { it.threadId != id }
            searchSessions(debounce = false)
            refreshAgentThreads()
            error = null
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = BridgeFailure.friendly(e, client.host)
            false
        }
    }

    suspend fun renameSnapshot(id: String) = client.renameSnapshot(id)
    suspend fun renameSession(snapshot: app.frange.bridge.RenameSnapshot, title: String): String = client.renameSession(snapshot, title)

    suspend fun refreshAgentThreads() {
        runCatching { client.agentThreads() }.getOrNull()?.let {
            agentThreads = it.threads.orEmpty()
        }
    }

    suspend fun refreshBotPresence(force: Boolean = false) {
        val targets = bots.mapNotNull { bot ->
            val name = bot.name?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            BotPresenceTarget(name, bot.canonicalId)
        }
        if (targets.isEmpty()) return
        val now = System.currentTimeMillis()
        if (!force && now - lastPresenceProbeMs < 30_000L) return
        runCatching { presenceService.readMany(targets, allowColdOpen = false) }.getOrNull()?.let {
            botPresence = it
            lastPresenceProbeMs = System.currentTimeMillis()
        }
    }

    suspend fun streamPushEvents(onKind: suspend (String) -> Unit) {
        client.streamFrangeEvents(onKind)
    }

    companion object {
        private fun unique(rows: List<SessionSummary>): List<SessionSummary> {
            val ids = mutableSetOf<String>()
            return rows.filter { row -> row.id?.takeIf { it.isNotEmpty() }?.let { ids.add(it) } == true }
        }
    }
}
