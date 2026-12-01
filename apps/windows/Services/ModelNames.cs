using System.Text.RegularExpressions;

namespace Hermes.Services;

public static partial class ModelNames
{
    private static readonly Dictionary<string, string> Casing = new(StringComparer.OrdinalIgnoreCase)
    {
        ["deepseek"] = "DeepSeek", ["gpt"] = "GPT", ["glm"] = "GLM", ["qwen"] = "Qwen", ["gemini"] = "Gemini",
        ["claude"] = "Claude", ["llama"] = "Llama", ["kimi"] = "Kimi", ["mistral"] = "Mistral", ["grok"] = "Grok",
        ["openai"] = "OpenAI", ["nvidia"] = "NVIDIA",
    };

    [GeneratedRegex(@"^\d{4,}$")]
    private static partial Regex BuildNumber();

    /// <summary>"deepseek-v4.1-flash-1017" becomes "DeepSeek V4.1 Flash": readable, with build dates dropped.</summary>
    public static string Pretty(string? id)
    {
        if (string.IsNullOrWhiteSpace(id)) return "Model";
        var name = id.Split('/').Last();
        var parts = Regex.Split(name, @"[-_\s:]+").Where(p => p.Length > 0).ToList();
        while (parts.Count > 1 && BuildNumber().IsMatch(parts[^1])) parts.RemoveAt(parts.Count - 1);
        return string.Join(' ', parts.Select(p => Casing.TryGetValue(p, out var known) ? known : char.ToUpperInvariant(p[0]) + p[1..]));
    }
}
