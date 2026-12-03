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
}
