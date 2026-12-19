package app.frange.kit

/**
 * The picker's pure rules: how a provider's flat model list folds its large-context siblings into
 * one row, which context budgets a model may be pinned to, and which reasoning levels a route
 * actually accepts. No Compose and no network here, so every rule is unit-tested.
 */
object ModelChoice {
    /** Hermes-side picker alias for a model's extended window; never sent to a provider as-is. */
    const val CONTEXT_SUFFIX = "-900k"

    /** Context budgets offered as explicit caps, smallest first. */
    val CONTEXT_PRESETS = listOf(256_000, 384_000, 512_000, 768_000, 900_000)

    fun isContextVariant(id: String): Boolean = id.endsWith(CONTEXT_SUFFIX)

    /** The id without its context-variant suffix (`gpt-6-luna-900k` -> `gpt-6-luna`). */
    fun baseId(id: String): String = id.removeSuffix(CONTEXT_SUFFIX)

    /** One picker row per model: the base id plus the extended sibling when the provider lists one. */
    data class Row(val baseId: String, val extendedId: String?) {
        val hasExtended: Boolean get() = extendedId != null
    }

    /**
     * Fold `x` and `x-900k` into one row per base, keeping the provider's own order. A provider that
     * lists only `x-900k` still yields the base row (with the variant attached), because the base id is
     * what the user recognises and what a budget cap applies to.
     */
    fun rows(models: List<String>): List<Row> {
        val seen = LinkedHashSet<String>()
        val extended = LinkedHashSet<String>()
        for (id in models) if (isContextVariant(id)) extended += id else seen += id
        for (id in extended) seen += baseId(id)
        return seen.map { base -> Row(base, extended.firstOrNull { baseId(it) == base }) }
    }

    /** Capabilities for a row, preferring the id that is actually selected and falling back to its base. */
    fun capabilities(
        capabilities: Map<String, ModelCapabilities>?,
        id: String,
    ): ModelCapabilities? = capabilities?.get(id) ?: capabilities?.get(baseId(id))

    /** The window a row advertises on this account, when the catalog knows one. */
    fun window(capabilities: ModelCapabilities?): Int? =
        capabilities?.contextWindow?.takeIf { it > 0 }

    fun budgetLabel(tokens: Int): String = when {
        tokens >= 1_000_000 -> "${tokens / 1_000_000}M"
        tokens % 1_000 == 0 -> "${tokens / 1_000}K"
        else -> "$tokens"
    }

    /** What a context choice means when applied. */
    sealed interface ContextPick {
        /** Whatever the route advertises (or the extended variant, when one was chosen). */
        data class Auto(val extended: Boolean) : ContextPick

        /** A durable `model.context_length` pin, so a 1M model can deliberately run at 512K. */
        data class Cap(val tokens: Int) : ContextPick
    }

    data class ContextOption(val label: String, val detail: String?, val pick: ContextPick)

    /**
     * Context choices for one model: Auto (and the extended variant when the provider lists one), then
     * every preset below the ceiling. The ceiling is the larger of the model's own window and the
     * extended variant's — an account whose catalog tops out at 872K must not be offered a 900K cap.
     * A window the catalog never states offers every preset rather than hiding the control.
     */
    fun contextOptions(hasExtended: Boolean, window: Int?, extendedWindow: Int? = null): List<ContextOption> {
        val ceiling = listOfNotNull(window, extendedWindow).maxOrNull()
        val options = mutableListOf(
            ContextOption(
                label = if (hasExtended) "Auto" else "Standard",
                detail = window?.let { budgetLabel(it) }
                    ?: if (hasExtended) "advertised window" else null,
                pick = ContextPick.Auto(extended = false),
            ),
        )
        if (hasExtended) {
            options += ContextOption(
                label = "Extended",
                detail = (extendedWindow ?: window)?.let { budgetLabel(it) } ?: "large window",
                pick = ContextPick.Auto(extended = true),
            )
        }
        for (tokens in CONTEXT_PRESETS) {
            if (ceiling != null && tokens >= ceiling) continue
            options += ContextOption("${budgetLabel(tokens)} cap", null, ContextPick.Cap(tokens))
        }
        return options
    }
}

/** Reasoning-effort vocabulary, labels, and which levels a model may actually be given. */
object ReasoningEffort {
    /** Low to high, the order the gateway clamps along. `ultra` is Hermes-internal (Codex's top tier). */
    val LADDER = listOf("none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra")

    /** Human labels; `xhigh` is what Hermes calls Extra High. */
    fun label(effort: String?): String = when (effort?.lowercase()) {
        null, "" -> "Default"
        "none" -> "Off"
        "minimal" -> "Minimal"
        "low" -> "Low"
        "medium" -> "Medium"
        "high" -> "High"
        "xhigh" -> "Extra High"
        "max" -> "Max"
        "ultra" -> "Ultra"
        else -> effort.replaceFirstChar { it.uppercase() }
    }

    /**
     * Levels to offer for one model. A model that takes no reasoning gets none; a declared list
     * (`reasoning_efforts`) wins over the full ladder; a model whose thinking cannot be disabled has
     * no "Off". The catalog going silent keeps the whole ladder, which is only ever a no-op level.
     */
    fun choices(capabilities: ModelCapabilities?): List<String> {
        if (capabilities?.reasoning == false) return emptyList()
        val declared = capabilities?.reasoningEfforts
            ?.map { it.lowercase() }
            ?.filter { it in LADDER }
            ?.distinct()
            ?.takeIf { it.isNotEmpty() }
        val levels = declared ?: LADDER
        return if (capabilities?.canDisableReasoning == false) levels.filter { it != "none" } else levels
    }

    fun isOffered(effort: String, capabilities: ModelCapabilities?): Boolean =
        effort.lowercase() in choices(capabilities)
}