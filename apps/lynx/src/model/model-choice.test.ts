import { describe, expect, it } from "vitest";
import {
  ModelChoice, ModelProvider, ReasoningEffort,
} from "./model-choice";

describe("ModelChoice", () => {
  it("folds extended siblings into one row in provider order", () => {
    const result = ModelChoice.rows(["gpt-6-luna", "gpt-6-luna-900k", "gpt-6.2-sol"]);
    expect(result.map((row) => row.baseId)).toEqual(["gpt-6-luna", "gpt-6.2-sol"]);
    expect(result[0]).toMatchObject({ extendedId: "gpt-6-luna-900k", hasExtended: true });
    expect(result[1]?.hasExtended).toBe(false);
  });

  it("offers the base for a lone variant", () => {
    expect(ModelChoice.rows(["gpt-6-luna-900k"])).toEqual([
      { baseId: "gpt-6-luna", extendedId: "gpt-6-luna-900k", hasExtended: true },
    ]);
  });

  it("only strips the context suffix", () => {
    expect(ModelChoice.isContextVariant("gpt-6-luna-900k")).toBe(true);
    expect(ModelChoice.isContextVariant("gpt-6-luna")).toBe(false);
    expect(ModelChoice.baseId("gpt-6-luna-900k")).toBe("gpt-6-luna");
    expect(ModelChoice.baseId("gpt-6-luna")).toBe("gpt-6-luna");
  });

  it("prefers variant capabilities and falls back to base", () => {
    const map = { "gpt-6-luna": { context_window: 900_000, reasoning: true } };
    expect(ModelChoice.capabilities(map, "gpt-6-luna-900k")).toBe(map["gpt-6-luna"]);
    expect(ModelChoice.capabilities(null as never, "gpt-6-luna")).toBeUndefined();
    expect(ModelChoice.capabilities({
      "gpt-6-luna": { context_window: 900_000 },
      "gpt-6-luna-900k": { context_window: 1_000_000 },
    }, "gpt-6-luna-900k")?.context_window).toBe(1_000_000);
  });

  it("reads a positive advertised window", () => {
    expect(ModelChoice.window({ context_window: 900_000 })).toBe(900_000);
    expect(ModelChoice.window({ context_window: 0 })).toBeNull();
    expect(ModelChoice.window(null)).toBeNull();
  });

  it("offers extended and only caps below the known window", () => {
    const options = ModelChoice.contextOptions(true, 1_000_000, 1_000_000);
    expect(options.map((option) => option.label)).toEqual([
      "Auto", "Extended", "256K cap", "384K cap", "512K cap", "768K cap", "900K cap",
    ]);
    expect(options[1]?.pick).toEqual({ kind: "auto", extended: true });
    expect(options[4]?.pick).toEqual({ kind: "cap", tokens: 512_000 });
    expect(options[1]?.detail).toBe("1M");
  });

  it("drops caps at or above the model window", () => {
    expect(ModelChoice.contextOptions(false, 400_000).map((option) => option.label))
      .toEqual(["Standard", "256K cap", "384K cap"]);
  });

  it("applies the greater extended account ceiling", () => {
    const options = ModelChoice.contextOptions(true, 400_000, 872_000);
    expect(options.map((option) => option.label)).toContain("768K cap");
    expect(options.map((option) => option.label)).not.toContain("900K cap");
    expect(options.find((option) => option.label === "Extended")?.detail).toBe("872K");
  });

  it("offers all presets when the window is unknown", () => {
    const options = ModelChoice.contextOptions(false, null);
    expect(options).toHaveLength(1 + ModelChoice.CONTEXT_PRESETS.length);
    expect(options[0]?.label).toBe("Standard");
  });

  it("formats context budgets", () => {
    expect(ModelChoice.budgetLabel(256_000)).toBe("256K");
    expect(ModelChoice.budgetLabel(900_000)).toBe("900K");
    expect(ModelChoice.budgetLabel(1_000_000)).toBe("1M");
  });

  it("accepts raw snake_case gateway JSON as the public typed shape", () => {
    const payload: unknown = JSON.parse('{"slug":"openai","name":"OpenAI","models":["gpt-6-luna"],"capabilities":{"gpt-6-luna":{"reasoning":true,"context_window":872000,"reasoning_efforts":["low","high"],"can_disable_reasoning":false,"fast":true,"ultrafast":false,"daybreak":true}}}');
    const provider = payload as ModelProvider;
    expect(provider.capabilities?.["gpt-6-luna"]).toEqual({
      reasoning: true, context_window: 872_000, reasoning_efforts: ["low", "high"],
      can_disable_reasoning: false, fast: true, ultrafast: false, daybreak: true,
    });
    expect(ModelChoice.window(provider.capabilities?.["gpt-6-luna"])).toBe(872_000);
  });
});

describe("ReasoningEffort", () => {
  it("labels xhigh and none specially", () => {
    expect(ReasoningEffort.label("xhigh")).toBe("Extra High");
    expect(ReasoningEffort.label("none")).toBe("Off");
    expect(ReasoningEffort.label(null)).toBe("Default");
  });

  it("uses declared levels, honors reasoning=false, and removes none when disabling is forbidden", () => {
    expect(ReasoningEffort.choices({ reasoning: true, reasoning_efforts: ["low", "high", "max"] }))
      .toEqual(["low", "high", "max"]);
    expect(ReasoningEffort.choices({ reasoning: true, can_disable_reasoning: false }))
      .toEqual(ReasoningEffort.LADDER.filter((level) => level !== "none"));
    expect(ReasoningEffort.choices({ reasoning: false })).toEqual([]);
    expect(ReasoningEffort.choices(null)).toEqual(ReasoningEffort.LADDER);
  });

  it("filters unknown declared levels and handles offers case-insensitively", () => {
    expect(ReasoningEffort.choices({ reasoning_efforts: ["LOW", "invalid", "high", "low"] }))
      .toEqual(["low", "high"]);
    const caps = { reasoning_efforts: ["low", "high"] };
    expect(ReasoningEffort.isOffered("High", caps)).toBe(true);
    expect(ReasoningEffort.isOffered("xhigh", caps)).toBe(false);
  });
});
