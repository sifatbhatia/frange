import Foundation

public enum ModelNames {
    private static let casing = [
        "deepseek": "DeepSeek", "gpt": "GPT", "glm": "GLM", "qwen": "Qwen", "gemini": "Gemini",
        "claude": "Claude", "llama": "Llama", "kimi": "Kimi", "mistral": "Mistral", "grok": "Grok",
        "openai": "OpenAI", "nvidia": "NVIDIA"
    ]

    public static func pretty(_ id: String?) -> String {
        guard let id, !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return "Model" }
        let name = id.components(separatedBy: "/").last ?? ""
        let separators = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "-_:"))
        var parts = name.components(separatedBy: separators).filter { !$0.isEmpty }
        while parts.count > 1, let last = parts.last, last.range(of: #"^\d{4,}$"#, options: .regularExpression) != nil {
            parts.removeLast()
        }
        return parts.map { casing[$0.lowercased()] ?? ($0.prefix(1).uppercased() + $0.dropFirst()) }.joined(separator: " ")
    }

    /// Display names for one provider's list: pretty names, except where two models would read the
    /// same ("deepseek-v4-flash" and "deepseek-v4-flash-0731"): those show their id instead.
    public static func labels(_ models: [String], names: [String: String]) -> [String: String] {
        let pretty = Dictionary(models.map { ($0, names[$0] ?? Self.pretty($0)) }, uniquingKeysWith: { first, _ in first })
        var counts: [String: Int] = [:]
        for name in pretty.values { counts[name, default: 0] += 1 }
        return pretty.reduce(into: [:]) { result, entry in
            let id = entry.key.components(separatedBy: "/").last ?? entry.key
            result[entry.key] = (counts[entry.value] ?? 0) > 1 ? "\(entry.value) · \(id)" : entry.value
        }
    }
}
