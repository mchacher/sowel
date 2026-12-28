import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { DATA_CATEGORIES, ORDER_CATEGORIES } from "./category-table.js";
import { FORMER_DATA_NAMES, FORMER_ORDER_NAMES } from "./former-names.js";

it("a former name is no category of today, and its current name is one", () => {
  for (const [former, current] of Object.entries(FORMER_DATA_NAMES)) {
    expect(DATA_CATEGORIES).not.toHaveProperty(former);
    expect(DATA_CATEGORIES).toHaveProperty(current);
  }
  for (const [former, current] of Object.entries(FORMER_ORDER_NAMES)) {
    expect(ORDER_CATEGORIES).not.toHaveProperty(former);
    expect(ORDER_CATEGORIES).toHaveProperty(current);
  }
});

it("the former names are written in former-names.ts alone", () => {
  const root = resolve(import.meta.dirname, "../..");
  const files = ["src", "ui/src"].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: "utf-8" })
      // The tests' own files excepted: some store what an older Sowel wrote.
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|^test-helpers\b/.test(f))
      .map((f) => join(dir, f)),
  );
  expect(files.length).toBeGreaterThan(500);
  // Two former names live on as roles, and as keys of what Sowel computes.
  const roles = ["cycle_energy", "cover_state", "gate_state"];
  // And two are the fields of a weather forecast.
  const fields = ["uv", "solar_radiation"];
  const names = Object.keys({ ...FORMER_DATA_NAMES, ...FORMER_ORDER_NAMES }).filter(
    (n) => ![...roles, ...fields].includes(n),
  );
  const quoted = new RegExp(`["'\`.](${names.join("|")})["'\`]|^\\s*(${names.join("|")}):`, "m");
  const asCategory = new RegExp(`category[^\\n]{0,20}"(${[...roles, ...fields].join("|")})"`);
  const users = files.filter((f) => {
    const text = readFileSync(join(root, f), "utf-8");
    return quoted.test(text) || asCategory.test(text);
  });
  expect(users).toEqual([join("src", "shared", "former-names.ts")]);
});
