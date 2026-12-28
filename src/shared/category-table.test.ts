import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DATA_CATEGORIES,
  ORDER_CATEGORIES,
  type DataCategoryRule,
  type OrderCategoryRule,
} from "./category-table.js";

/** `CATEGORY_EXPECTED_TYPE` of constants.ts (spec 150), as it was the day the table replaced it. */
const EXPECTED_TYPE_BEFORE: Record<string, string> = {
  motion: "boolean",
  contact_door: "boolean",
  contact_window: "boolean",
  water_leak: "boolean",
  smoke: "boolean",
  on_off_state: "boolean",
  camera_monitoring: "boolean",
  media_mute: "boolean",
  temperature: "number",
  temperature_outdoor: "number",
  temperature_device: "number",
  temperature_water: "number",
  temperature_soil: "number",
  temperature_other: "number",
  humidity: "number",
  humidity_outdoor: "number",
  humidity_soil: "number",
  humidity_other: "number",
  pressure: "number",
  luminosity: "number",
  battery: "number",
  battery_runtime: "number",
  ups_load: "number",
  ev_charge_current: "number",
  ev_session_energy: "number",
  ev_battery_level: "number",
  ev_range: "number",
  ev_plugged: "boolean",
  ev_at_home: "boolean",
  ev_mileage: "number",
  ev_charge_limit: "number",
  ev_charge_power: "number",
  battery_power: "number",
  home_battery_level: "number",
  cycle_progress: "number",
  cycle_remaining_time: "number",
  cycle_energy: "number",
  cycle_water: "number",
  power: "number",
  energy: "number",
  voltage: "number",
  current: "number",
  co2: "number",
  voc: "number",
  noise: "number",
  rain: "number",
  wind: "number",
  uv: "number",
  solar_radiation: "number",
  setpoint: "number",
  shutter_position: "number",
  light_brightness: "number",
  media_volume: "number",
  media_channel: "text",
  pool_water_temperature: "number",
  pool_temperature_setpoint: "number",
  runtime_daily: "number",
  display_brightness: "number",
  rssi: "number",
  uptime: "number",
};

/** The members of a string union, read in a source file. */
function union(path: string, name: string): string[] {
  const source = readFileSync(new URL(path, import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  const start = source.indexOf(`export type ${name} =`);
  expect(start, `${name} in ${path}`).toBeGreaterThan(-1);
  const body = source.slice(start, source.indexOf(";", start));
  return [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

const dataRules = Object.entries(DATA_CATEGORIES) as [string, DataCategoryRule][];
const orderRules = Object.entries(ORDER_CATEGORIES) as [string, OrderCategoryRule][];

describe("category table (spec 268)", () => {
  it("keeps the type of every category that had one", () => {
    for (const [category, type] of Object.entries(EXPECTED_TYPE_BEFORE)) {
      expect(DATA_CATEGORIES[category as keyof typeof DATA_CATEGORIES].types, category).toEqual([
        type,
      ]);
    }
  });

  it.each([
    ["DataCategory", dataRules],
    ["OrderCategory", orderRules],
  ])("holds every %s, and the interface's copy of the types too", (name, rules) => {
    const known = rules.map(([category]) => category).sort();
    expect(union("./types.ts", name).sort()).toEqual(known);
    expect(union("../../ui/src/types.ts", name).sort()).toEqual(known);
  });

  it("says which way every boolean goes", () => {
    const silent = dataRules.filter(([, r]) => r.types[0] === "boolean" && !r.whenTrue);
    expect(silent.map(([c]) => c)).toEqual([]);
  });

  it("gives every number a unit, but for three that have none of their own", () => {
    const bare = dataRules.filter(([, r]) => r.types[0] === "number" && !r.unit).map(([c]) => c);
    expect(bare.sort()).toEqual(["media_volume", "uv", "voc"]);
  });

  it("gives an order the closed list of its reading", () => {
    for (const [category, order] of orderRules) {
      const read = order.reading && DATA_CATEGORIES[order.reading].values;
      if (read) expect(order.values, category).toEqual(read);
    }
  });
});

// The reference in the docs is written from the table. After a change:
//   UPDATE_DOCS=1 npx vitest run src/shared/category-table.test.ts
describe("the reference in the docs", () => {
  const code = (words: readonly string[]) => words.map((w) => `\`${w}\``).join(", ");
  const types = (r: { types: readonly string[] }) => (r.types.length ? code(r.types) : "any");
  const table = (head: string[], rows: string[][]) =>
    [head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");

  const blocks: Record<string, string> = {
    data: table(
      ["Category", "Type", "Unit", "Meaning", "`true` is", "Counts", "Values"],
      dataRules.map(([category, r]) => [
        code([category]),
        types(r),
        [r.unit, ...(r.accepts ?? [])].filter(Boolean).join(", "),
        r.meaning,
        r.whenTrue ?? "",
        r.counts
          ? { increment: "since the last report", hour: "one hour", total: "total" }[r.counts]
          : "",
        code(r.values ?? []),
      ]),
    ),
    order: table(
      ["Category", "Type", "Reading", "Meaning", "Values"],
      orderRules.map(([category, r]) => [
        code([category]),
        types(r),
        r.reading ? code([r.reading]) : "",
        r.meaning,
        code(r.values ?? []),
      ]),
    ),
  };

  /** Without the padding that prettier gives the columns. */
  const cells = (text: string) =>
    text
      .trim()
      .split("\n")
      .map((line) =>
        line
          .split("|")
          .map((cell) => cell.trim().replace(/^-+$/, "---"))
          .join("|"),
      );

  const page = new URL("../../docs/technical/data-model/devices.md", import.meta.url);

  it.each(["data", "order"])("lists the %s categories as the table does", async (name) => {
    const text = readFileSync(page, "utf8");
    const open = `<!-- ${name}-categories: generated from src/shared/category-table.ts -->`;
    const close = `<!-- /${name}-categories -->`;
    const [from, to] = [text.indexOf(open) + open.length, text.indexOf(close)];
    expect(to, `${open} in devices.md`).toBeGreaterThan(from);
    if (process.env.UPDATE_DOCS) {
      const { writeFileSync } = await import("node:fs");
      const { format } = await import("prettier");
      const next = `${text.slice(0, from)}\n\n${blocks[name]}\n\n${text.slice(to)}`;
      writeFileSync(page, await format(next, { parser: "markdown" }));
      return;
    }
    expect(cells(text.slice(from, to))).toEqual(cells(blocks[name]));
  });
});
