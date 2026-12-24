import type {
  ConnectionInfo,
  ConnectionKind,
  IntegrationInfo,
  IntegrationSettingDef,
  LocalizedText,
  PackageTier,
  PluginInfo,
  PluginManifest,
  PluginRequirement,
  ServiceInstanceView,
} from "../../types";
import {
  localizedDescription,
  localizedName,
  normalizeForSearch,
} from "../../lib/plugin-categories";

// Spec 243 — what the pages say of an integration, read from its declarations
// (registry entry, else its own manifest). No integration is named here (FR13).

/** The groups the pages have words for; any other is listed under "Others". */
export const GROUPS = ["devices", "climate", "energy", "weather", "car", "security"] as const;

/** One setting, with what the declarations add to the package's own definition. */
export interface Field extends IntegrationSettingDef {
  help?: string;
  unit?: string;
  min?: number;
  max?: number;
  pattern?: string;
  advanced: boolean;
}

export interface Entry {
  id: string;
  name: string;
  icon: string;
  examples: string;
  group: string;
  featured: boolean;
  /** What one must own, in a few words. */
  own?: string;
  account?: string;
  portal?: string;
  keywords: string[];
  kind: ConnectionKind;
  menu?: string;
  guide?: { how: string; trouble: string[] };
  fields: Field[];
  requires: PluginRequirement[];
  /** What the install and the trust notices need. */
  manifest: PluginManifest;
  tier: PackageTier;
  compatible: boolean;
}

type StoreManifest = PluginManifest & { compatible?: boolean; tier?: PackageTier };

export function entryOf(manifest: StoreManifest, lang: string, tier?: PackageTier): Entry {
  const info: ConnectionInfo = manifest.connection ?? {};
  const say = (text: LocalizedText | undefined) =>
    text && ((lang === "fr" ? text.fr : text.en) || undefined);
  return {
    id: manifest.id,
    name: localizedName(manifest, lang),
    icon: manifest.icon,
    examples: say(info.examples) ?? localizedDescription(manifest, lang),
    group: (GROUPS as readonly string[]).includes(info.group ?? "") ? info.group! : "other",
    featured: info.featured === true,
    own: say(info.own),
    account: info.account,
    portal: info.portal,
    keywords: [...(info.keywords ?? []), ...(manifest.tags ?? [])],
    kind: info.kind ?? "none",
    menu: say(info.menu),
    guide: info.guide && {
      how: say(info.guide.how) ?? "",
      trouble: (info.guide.trouble ?? []).flatMap((text) => say(text) ?? []),
    },
    fields: (manifest.settings ?? []).map((setting) => {
      const extra = info.settings?.[setting.key];
      return {
        ...setting,
        label: say(extra?.label) ?? setting.label,
        help: say(extra?.help),
        unit: say(extra?.unit),
        min: extra?.min,
        max: extra?.max,
        pattern: extra?.pattern,
        advanced: extra?.advanced === true,
      };
    }),
    requires: manifest.requires ?? [],
    manifest,
    tier: tier ?? manifest.tier ?? "official",
    compatible: manifest.compatible !== false,
  };
}

/** The whole catalogue: the store leaves out what is installed. */
export function buildEntries(
  store: PluginManifest[],
  packages: PluginInfo[],
  lang: string,
): Entry[] {
  const isIntegration = (m: PluginManifest) => (m.type ?? "integration") !== "recipe";
  const installed = packages.filter((p) => isIntegration(p.manifest));
  const known = new Set(installed.map((p) => p.manifest.id));
  return [
    ...installed.map((p) => entryOf(p.manifest, lang, tierOf(p))),
    ...store.filter((m) => isIntegration(m) && !known.has(m.id)).map((m) => entryOf(m, lang)),
  ].sort((a, b) => a.name.localeCompare(b.name, lang));
}

const tierOf = (pack: PluginInfo): PackageTier =>
  pack.source === "personal" ? "personal" : "official";

/** The name an integration goes by, on a page that has only the list of the API. */
export function connectionName(
  integration: Pick<IntegrationInfo, "name" | "connection">,
  lang: string,
): string {
  const { name } = integration.connection ?? {};
  return (lang === "fr" ? name?.fr : name?.en) ?? integration.name;
}

/** `around`: what the page shows beside it, its services and its group. */
export function matches(entry: Entry, query: string, around: string[] = []): boolean {
  const text = normalizeForSearch(
    [entry.name, entry.examples, entry.account, entry.manifest.name, ...entry.keywords, ...around]
      .filter(Boolean)
      .join(" "),
  );
  return normalizeForSearch(query.trim())
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/**
 * The integration a service belongs to: the only one of the catalogue able to
 * use it, and that does. Null for one several could share.
 */
export function ownerOf(service: ServiceInstanceView, entries: Entry[]): string | null {
  const able = entries.filter((e) =>
    e.requires.some((r) => service.provides.includes(r.capability)),
  );
  return able.length === 1 && service.plugins.length === 1 && service.plugins[0] === able[0].id
    ? able[0].id
    : null;
}

export type FieldProblem =
  { reason: "required" | "number" | "pattern" } | { reason: "min" | "max"; limit: number };

/**
 * The rules the server applies (`settingProblem`), before asking it. A value it
 * already has is not in question: it may be older than the rule.
 */
export function fieldProblem(field: Field, value: string, saved?: string): FieldProblem | null {
  const text = value.trim();
  if (text === "") return field.required ? { reason: "required" } : null;
  if (text === saved) return null;
  if (field.type === "number") {
    const n = Number(text);
    if (!Number.isFinite(n)) return { reason: "number" };
    if (field.min !== undefined && n < field.min) return { reason: "min", limit: field.min };
    if (field.max !== undefined && n > field.max) return { reason: "max", limit: field.max };
  }
  if (field.pattern && !new RegExp(`^(?:${field.pattern})$`).test(text)) {
    return { reason: "pattern" };
  }
  return null;
}
