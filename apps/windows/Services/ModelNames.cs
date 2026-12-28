using System.Text.Json.Nodes;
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

    /// <summary>Display names for one provider's list: pretty names, except where two models would read the
    /// same ("deepseek-v4-flash" and "deepseek-v4-flash-0731"): those show their id instead.</summary>
    public static Dictionary<string, string> Labels(IEnumerable<string> models, Func<string, string?> name)
    {
        var pretty = new Dictionary<string, string>();
        foreach (var m in models)
        {
            var supplied = name(m)?.Trim();
            pretty.TryAdd(m, string.IsNullOrEmpty(supplied) || supplied == m ? Pretty(m) : supplied);
        }
        var counts = pretty.Values.GroupBy(v => v).ToDictionary(g => g.Key, g => g.Count());
        return pretty.ToDictionary(e => e.Key, e => counts[e.Value] > 1 ? $"{e.Value} · {e.Key}" : e.Value);
    }
}

public sealed record ModelOption(string Model, string Provider, string Label, string ProviderName, bool Active)
{
    public override string ToString() => $"{Label}, {ProviderName}";

    public static ModelOption[] AgentCatalog(JsonNode options)
    {
        // Agent IDs are opaque. Never substitute Hermes providers on an older bridge.
        var selected = options["model"]?.GetValue<string>();
        var result = new List<ModelOption>();
        foreach (var row in (options["agentModels"] as JsonArray ?? []).OfType<JsonObject>())
        {
            if (row["value"]?.GetValue<string>() is not { Length: > 0 } id) continue;
            var label = row["name"]?.GetValue<string>() ?? id;
            result.Add(new(id, "", label, label == id ? "Agent" : id, id == selected));
        }
        return [.. result.OrderByDescending(m => m.Active)];
    }

    public static ModelOption[] Catalog(JsonNode options, string current)
    {
        var selected = options["model"]?.GetValue<string>() ?? current;
        var owner = options["provider"]?.GetValue<string>();
        var rows = new List<ModelOption>();
        var seen = new HashSet<(string, string)>();
        foreach (var group in (options["providers"] as JsonArray ?? []).OfType<JsonObject>())
        {
            var slug = group["slug"]?.GetValue<string>() ?? "";
            var name = group["name"]?.GetValue<string>() ?? slug;
            var ids = (group["models"] as JsonArray ?? []).OfType<JsonValue>()
                .Select(m => m.GetValue<string>()).Where(m => !string.IsNullOrWhiteSpace(m) && seen.Add((slug, m)));
            var names = group["names"] as JsonObject;
            var labels = ModelNames.Labels(ids, id => names?[id]?.GetValue<string>());
            foreach (var (model, label) in labels)
            {
                var match = (model == selected || label == selected) && (string.IsNullOrEmpty(owner) || owner == slug);
                var caps = group["capabilities"] as JsonObject;
                var baseId = model.EndsWith("-900k", StringComparison.Ordinal) ? model[..^5] : model;
                rows.Add(new(model, slug, label, name, match)
                {
                    Efforts = ReasoningChoices((caps?[model] ?? caps?[baseId]) as JsonObject),
                });
            }
        }
        return rows.OrderByDescending(r => r.Active).ToArray();
    }

    public string[] Efforts { get; init; } = [];

    private static string[] ReasoningChoices(JsonObject? capabilities)
    {
        if (capabilities?["reasoning"]?.GetValue<bool>() == false) return [];
        string[] ladder = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
        var declared = (capabilities?["reasoning_efforts"] as JsonArray ?? [])
            .OfType<JsonValue>().Select(value => value.ToString().ToLowerInvariant())
            .Where(ladder.Contains).Distinct().ToArray();
        var choices = declared.Length > 0 ? declared : ladder;
        return capabilities?["can_disable_reasoning"]?.GetValue<bool>() == false
            ? choices.Where(level => level != "none").ToArray() : choices;
    }

    public bool Matches(string query) =>
        Label.Contains(query, StringComparison.OrdinalIgnoreCase) ||
        Model.Contains(query, StringComparison.OrdinalIgnoreCase) ||
        ProviderName.Contains(query, StringComparison.OrdinalIgnoreCase) ||
        Provider.Contains(query, StringComparison.OrdinalIgnoreCase);
}
