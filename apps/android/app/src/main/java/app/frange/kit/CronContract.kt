package app.frange.kit

import kotlinx.serialization.json.JsonElement

/**
 * Pure `/api/automation/cron` payload construction — the Android mirror of
 * Windows `Services/CronContract.cs`, pinned by the shared cases in
 * tests-shared/contracts/cron.json. Values are trimmed, blank optionals are
 * omitted, and mutations address the job by canonical `job_id` (never the
 * display name) with an optional trimmed `profile`.
 */
object CronContract {
    fun create(name: String?, schedule: String, prompt: String, deliver: String?): MutableMap<String, JsonElement> {
        val cleanSchedule = schedule.trim()
        val cleanPrompt = prompt.trim()
        if (cleanSchedule.isEmpty() || cleanPrompt.isEmpty()) {
            throw IllegalArgumentException("Schedule and prompt are required.")
        }
        val body = mutableMapOf(
            "action" to jsonString("add"),
            "schedule" to jsonString(cleanSchedule),
            "prompt" to jsonString(cleanPrompt),
        )
        addOptional(body, "name", name)
        addOptional(body, "deliver", deliver)
        return body
    }

    fun mutation(item: AutomationItem, action: String): MutableMap<String, JsonElement> {
        val jobId = item.jobId?.trim().orEmpty()
        if (!item.isCron || jobId.isEmpty()) {
            throw IllegalStateException("A cron job id is required for this action.")
        }
        if (action !in MUTATION_ACTIONS) {
            throw IllegalArgumentException("Unsupported cron action.")
        }
        val body = mutableMapOf(
            "action" to jsonString(action),
            "job_id" to jsonString(jobId),
        )
        addOptional(body, "profile", item.scopedProfile)
        return body
    }

    private val MUTATION_ACTIONS = setOf("pause", "resume", "remove")

    private fun addOptional(body: MutableMap<String, JsonElement>, key: String, value: String?) {
        val clean = value?.trim()
        if (!clean.isNullOrEmpty()) body[key] = jsonString(clean)
    }
}
