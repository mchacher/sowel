import type {
  ConnectionInfo,
  ConnectionKind,
  LocalizedText,
  SettingInfo,
} from "../shared/types.js";

/**
 * Groups of the integrations catalogue (spec 243). Closed list, its labels are in
 * the UI locales. An entry with another group is shown under "Others".
 */
export const CONNECTION_GROUPS = [
  "devices",
  "climate",
  "energy",
  "weather",
  "car",
  "security",
] as const;

const KINDS: readonly ConnectionKind[] = ["pairing", "push", "account", "local", "none"];
const MAX_PATTERN_LENGTH = 200;
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const text = (v: unknown): LocalizedText | undefined =>
  isRecord(v) && typeof v.en === "string" && typeof v.fr === "string" && v.en && v.fr
    ? { en: v.en, fr: v.fr }
    : undefined;

const word = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const finite = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** Copy without the undefined fields, or undefined when nothing is left. */
function compact<T extends object>(value: T): T | undefined {
  const kept = Object.entries(value).filter(([, v]) => v !== undefined);
  return kept.length > 0 ? (Object.fromEntries(kept) as T) : undefined;
}

/** The compiled pattern of a setting, or null when it is absent or unusable. */
export function settingPattern(pattern: string | undefined): RegExp | null {
  if (!pattern || pattern.length > MAX_PATTERN_LENGTH) return null;
  try {
    new RegExp(pattern); // alone first: "a)|(b" would close our own group
    return new RegExp(`^(?:${pattern})$`);
  } catch {
    return null;
  }
}

function parseSetting(raw: unknown): SettingInfo | undefined {
  if (!isRecord(raw)) return undefined;
  const pattern = word(raw.pattern);
  const [min, max] = [finite(raw.min), finite(raw.max)];
  // Limits nothing can meet would make the setting impossible to change.
  const possible = min === undefined || max === undefined || min <= max;
  return compact<SettingInfo>({
    label: text(raw.label),
    help: text(raw.help),
    unit: text(raw.unit),
    min: possible ? min : undefined,
    max: possible ? max : undefined,
    pattern: settingPattern(pattern) ? pattern : undefined,
    advanced: raw.advanced === true ? true : undefined,
  });
}

/**
 * The `connection` block of a registry entry or a manifest, with every field
 * that is not what it should be left out: it can come from a personal source,
 * and a page must never break on it.
 */
export function parseConnection(raw: unknown): ConnectionInfo | undefined {
  if (!isRecord(raw)) return undefined;
  const how = isRecord(raw.guide) ? text(raw.guide.how) : undefined;
  const trouble =
    isRecord(raw.guide) && Array.isArray(raw.guide.trouble)
      ? raw.guide.trouble.map(text).filter((t): t is LocalizedText => t !== undefined)
      : [];
  const portal = word(raw.portal);
  const settings = isRecord(raw.settings)
    ? Object.entries(raw.settings).flatMap(([key, value]): Array<[string, SettingInfo]> => {
        const info = parseSetting(value);
        return info ? [[key, info]] : [];
      })
    : [];
  return compact<ConnectionInfo>({
    name: text(raw.name),
    examples: text(raw.examples),
    group: word(raw.group),
    featured: raw.featured === true ? true : undefined,
    own: text(raw.own),
    account: word(raw.account),
    portal: portal && HOST.test(portal) ? portal : undefined,
    keywords: Array.isArray(raw.keywords)
      ? raw.keywords.filter((k): k is string => typeof k === "string")
      : undefined,
    kind: KINDS.find((k) => k === raw.kind),
    menu: text(raw.menu),
    guide: how ? { how, ...(trouble.length > 0 ? { trouble } : {}) } : undefined,
    settings: settings.length > 0 ? Object.fromEntries(settings) : undefined,
  });
}

export type SettingProblem =
  | { reason: "number" }
  | { reason: "min"; limit: number }
  | { reason: "max"; limit: number }
  | { reason: "pattern" };

/** What is wrong with a value, or null. An empty value is always accepted: it clears. */
export function settingProblem(
  info: SettingInfo | undefined,
  value: string,
): SettingProblem | null {
  const typed = value.trim();
  if (!info || typed === "") return null;
  if (info.min !== undefined || info.max !== undefined) {
    const n = Number(typed);
    if (!Number.isFinite(n)) return { reason: "number" };
    if (info.min !== undefined && n < info.min) return { reason: "min", limit: info.min };
    if (info.max !== undefined && n > info.max) return { reason: "max", limit: info.max };
  }
  const pattern = settingPattern(info.pattern);
  return pattern && !pattern.test(typed) ? { reason: "pattern" } : null;
}

/** The same in one English sentence, for a client that does not word it itself. */
export function describeProblem(key: string, problem: SettingProblem): string {
  switch (problem.reason) {
    case "number":
      return `${key}: a number is expected`;
    case "min":
      return `${key}: ${problem.limit} at least`;
    case "max":
      return `${key}: ${problem.limit} at most`;
    case "pattern":
      return `${key}: this value is not accepted`;
  }
}
