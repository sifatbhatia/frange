package app.frange.kit

object ModelNames {
    private val casing = mapOf(
        "deepseek" to "DeepSeek", "gpt" to "GPT", "glm" to "GLM", "qwen" to "Qwen",
        "gemini" to "Gemini", "claude" to "Claude", "llama" to "Llama", "kimi" to "Kimi",
        "mistral" to "Mistral", "grok" to "Grok", "openai" to "OpenAI", "nvidia" to "NVIDIA",
    )
    private val yearSuffix = Regex("^\\d{4,}$")

    fun pretty(id: String?): String {
        if (id.isNullOrBlank()) return "Model"
        val name = id.substringAfterLast('/')
        val parts = name.split(Regex("[\\s\\-_:\\r\\n\\t\\u000B\\f\\u0085\\u00A0\\u2028\\u2029]+"))
            .filter { it.isNotEmpty() }
            .toMutableList()
        while (parts.size > 1 && yearSuffix.matches(parts.last())) {
            parts.removeAt(parts.size - 1)
        }
        return parts.joinToString(" ") { part ->
            casing[part.lowercase()] ?: part.replaceFirstChar { it.uppercase() }
        }
    }
}
