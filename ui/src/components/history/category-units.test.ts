import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DATA_CATEGORIES } from "../../../../src/shared/category-table";
import { CATEGORY_UNITS, isCumulativeBarChart } from "./history-utils";

// Spec 268: the charts keep their own short maps, because the category table
// carries sentences that have no place in the first load. They must agree.
describe("the charts and the category table", () => {
  const rules = Object.entries(DATA_CATEGORIES);

  it("draw each category in the unit it is read in", () => {
    // The history serves energy in kWh; a plugin declares it in Wh.
    const { energy, ...units } = CATEGORY_UNITS;
    expect(energy).toBe("kWh");
    for (const [category, unit] of Object.entries(units)) {
      expect(DATA_CATEGORIES[category as keyof typeof DATA_CATEGORIES].unit, category).toBe(unit);
    }
  });

  it("draw as bars what Sowel adds up", () => {
    const bars = rules.filter(([category]) => isCumulativeBarChart(category)).map(([c]) => c);
    const added = rules.filter(([, r]) => r.counts && r.counts !== "total").map(([c]) => c);
    expect(bars).toEqual(added);
  });

  it("does not load the table in the interface", () => {
    const src = fileURLToPath(new URL("../../", import.meta.url));
    const loaders = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .filter((f) => /shared\/category-(table|check)/.test(readFileSync(join(src, f), "utf8")));
    expect(loaders).toEqual([]);
  });
});
