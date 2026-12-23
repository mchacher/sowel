import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONNECTION_GROUPS,
  parseConnection,
  settingPattern,
  settingProblem,
} from "./connection-info.js";
import type { RegistryEntry } from "./registry-types.js";

const t = (s: string) => ({ en: s, fr: s });

describe("parseConnection (spec 243)", () => {
  it("keeps a well-formed block as it is", () => {
    const block = {
      name: t("Zigbee"),
      examples: t("Bulbs"),
      group: "devices",
      featured: true,
      own: t("Dongle"),
      account: "Acme",
      portal: "dev.acme.com",
      keywords: ["ikea"],
      kind: "pairing",
      menu: t("Settings"),
      guide: { how: t("Hold"), trouble: [t("Reset")] },
      settings: { poll: { label: t("Every"), unit: t("s"), min: 5, max: 9, pattern: "\\d+" } },
    };
    expect(parseConnection(block)).toEqual(block);
  });

  it("drops what is not what it should be, and keeps the rest", () => {
    expect(
      parseConnection({
        name: "Zigbee",
        examples: { en: "only English" },
        kind: "telepathy",
        portal: "https://evil.example/x",
        keywords: ["ok", 3],
        guide: { trouble: [t("no how")] },
        settings: {
          a: { min: "5" },
          b: { pattern: "(" },
          c: { advanced: true, min: 9, max: 1 },
          d: null,
          e: { pattern: "a)|(b" },
        },
        surprise: 1,
      }),
    ).toEqual({ keywords: ["ok"], settings: { c: { advanced: true } } });
  });

  it("gives nothing for nothing", () => {
    for (const raw of [undefined, null, "x", [], {}]) expect(parseConnection(raw)).toBeUndefined();
  });
});

describe("settingProblem (spec 243)", () => {
  it("checks the limits, and accepts an empty value", () => {
    const info = { min: 60, max: 600 };
    expect(settingProblem(info, "60")).toBeNull();
    expect(settingProblem(info, "")).toBeNull();
    expect(settingProblem(info, "59")).toEqual({ reason: "min", limit: 60 });
    expect(settingProblem(info, "601")).toEqual({ reason: "max", limit: 600 });
    expect(settingProblem(info, "abc")).toEqual({ reason: "number" });
  });

  it("matches the whole value, and ignores a pattern that cannot be used", () => {
    expect(settingProblem({ pattern: "a|b" }, "ab")).toEqual({ reason: "pattern" });
    expect(settingProblem({ pattern: "a|b" }, "b")).toBeNull();
    expect(settingProblem({ pattern: "(" }, "x")).toBeNull();
    expect(settingPattern("a".repeat(201))).toBeNull();
    expect(settingProblem(undefined, "x")).toBeNull();
  });
});

describe("plugins/registry.json, connection blocks (spec 243)", () => {
  const entries = (
    JSON.parse(
      readFileSync(resolve(import.meta.dirname, "../../plugins/registry.json"), "utf-8"),
    ) as RegistryEntry[]
  ).filter((e) => e.type !== "recipe");

  it.each(entries.map((e) => [e.id, e] as const))("%s is complete", (_id, entry) => {
    const connection = parseConnection(entry.connection);
    // Nothing was dropped: every field is well formed, in both languages.
    expect(connection).toEqual(entry.connection);
    expect(connection?.name).toBeDefined();
    expect(connection?.examples).toBeDefined();
    expect(connection?.kind).toBeDefined();
    if (connection?.group) expect(CONNECTION_GROUPS).toContain(connection.group);
    // The devices of a `push` integration need to be told where to send.
    if (connection?.kind === "push") expect(connection.menu).toBeDefined();
  });

  it.each(entries.map((e) => [e.id, e] as const))("%s: its settings agree", (_id, entry) => {
    const keys = (entry.settings ?? []).map((s) => s.key);
    const filled = (entry.requires ?? []).flatMap((r) => Object.values(r.settings));
    for (const key of [...Object.keys(entry.connection?.settings ?? {}), ...filled]) {
      expect(keys).toContain(key);
    }
    // A default the plugin ships must never be refused by our own limits.
    for (const def of entry.settings ?? []) {
      const info = entry.connection?.settings?.[def.key];
      expect(settingProblem(info, def.defaultValue ?? "")).toBeNull();
    }
  });
});
