/** Gateway model capability fields use snake_case on the wire. */
export interface ModelCapabilities {
  fast?: boolean;
  reasoning?: boolean;
  ultrafast?: boolean;
  daybreak?: boolean;
  context_window?: number;
  reasoning_efforts?: string[];
  can_disable_reasoning?: boolean;
}

export interface ModelProvider {
  names?: Record<string, string>;
  is_current?: boolean;
  slug?: string;
  name?: string;
  models?: string[];
  capabilities?: Record<string, ModelCapabilities>;
}

export const CONTEXT_SUFFIX = "-900k";
export const CONTEXT_PRESETS = [256_000, 384_000, 512_000, 768_000, 900_000] as const;

export interface ModelRow {
  baseId: string;
  extendedId: string | null;
  hasExtended: boolean;
}

export type ContextPick = { kind: "auto"; extended: boolean } | { kind: "cap"; tokens: number };
export interface ContextOption {
  label: string;
  detail: string | null;
  pick: ContextPick;
}

export function isContextVariant(id: string): boolean {
  return id.endsWith(CONTEXT_SUFFIX);
}

export function baseId(id: string): string {
  return isContextVariant(id) ? id.slice(0, -CONTEXT_SUFFIX.length) : id;
}

/** Fold variants into the base row while retaining first-seen provider order. */
export function rows(models: string[]): ModelRow[] {
  const bases = new Set<string>();
  const variants = new Set<string>();
  for (const id of models) (isContextVariant(id) ? variants : bases).add(id);
  for (const id of variants) bases.add(baseId(id));
  return [...bases].map((id) => {
    const extendedId = [...variants].find((variant) => baseId(variant) === id) ?? null;
    return { baseId: id, extendedId, hasExtended: extendedId !== null };
  });
}

export function capabilities(
  map: Record<string, ModelCapabilities> | undefined,
  id: string,
): ModelCapabilities | undefined {
  return map?.[id] ?? map?.[baseId(id)];
}

export function window(caps: ModelCapabilities | null | undefined): number | null {
  return caps?.context_window && caps.context_window > 0 ? caps.context_window : null;
}

export function budgetLabel(tokens: number): string {
  if (tokens >= 1_000_000) return `${Math.trunc(tokens / 1_000_000)}M`;
  if (tokens % 1_000 === 0) return `${tokens / 1_000}K`;
  return `${tokens}`;
}

export function contextOptions(
  hasExtended: boolean,
  modelWindow: number | null,
  extendedWindow?: number | null,
): ContextOption[] {
  const result: ContextOption[] = [{
    label: hasExtended ? "Auto" : "Standard",
    detail: hasExtended ? "advertised window" : modelWindow === null ? null : budgetLabel(modelWindow),
    pick: { kind: "auto", extended: false },
  }];
  if (hasExtended) {
    result.push({
      label: "Extended",
      detail: extendedWindow == null ? "large window" : budgetLabel(extendedWindow),
      pick: { kind: "auto", extended: true },
    });
  }
  const ceiling = modelWindow == null ? extendedWindow : extendedWindow == null
    ? modelWindow
    : Math.max(modelWindow, extendedWindow);
  for (const tokens of CONTEXT_PRESETS) {
    if (ceiling != null && tokens >= ceiling) continue;
    result.push({ label: `${budgetLabel(tokens)} cap`, detail: null, pick: { kind: "cap", tokens } });
  }
  return result;
}

export const REASONING_LADDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as const;

export function reasoningLabel(effort: string | null | undefined): string {
  if (effort == null || effort === "") return "Default";
  const normalized = effort.toLowerCase();
  const labels: Record<string, string> = {
    none: "Off", minimal: "Minimal", low: "Low", medium: "Medium",
    high: "High", xhigh: "Extra High", max: "Max", ultra: "Ultra",
  };
  return labels[normalized] ?? effort[0].toUpperCase() + effort.slice(1);
}

export function reasoningChoices(caps: ModelCapabilities | null | undefined): string[] {
  if (caps?.reasoning === false) return [];
  const declared = caps?.reasoning_efforts
    ?.map((level) => level.toLowerCase())
    .filter((level, index, all): level is typeof REASONING_LADDER[number] =>
      (REASONING_LADDER as readonly string[]).includes(level) && all.indexOf(level) === index);
  const levels: readonly string[] = declared?.length ? declared : REASONING_LADDER;
  return caps?.can_disable_reasoning === false ? levels.filter((level) => level !== "none") : [...levels];
}

export function isReasoningOffered(effort: string, caps: ModelCapabilities | null | undefined): boolean {
  return reasoningChoices(caps).includes(effort.toLowerCase());
}

export const ModelChoice = {
  CONTEXT_SUFFIX, CONTEXT_PRESETS, isContextVariant, baseId, rows, capabilities, window, budgetLabel, contextOptions,
};
export const ReasoningEffort = {
  LADDER: REASONING_LADDER, label: reasoningLabel, choices: reasoningChoices, isOffered: isReasoningOffered,
};
