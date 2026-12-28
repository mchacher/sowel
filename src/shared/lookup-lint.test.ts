import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Spec 266 — the lint rule against a new local lookup by on/off or brightness,
// checked on a fixture: a rule that matches nothing would say nothing. The interface's
// configuration has its own copy of this test: CI installs them apart.
const root = fileURLToPath(new URL("../..", import.meta.url));
const LINES = [
  `type B = { alias: string; category?: string };`,
  `export const a = (l: B[]) => l.find((b) => b.category === "on_off_state");`,
  `export const b = (l: B[]) => l.filter((b) => b.alias === "x" || "toggle_power" === b.category);`,
  `export const c = (l?: B[]) => l?.some((b) => { return b.category === "set_brightness"; });`,
  `export const d = (l: B[]) => l.find((b) => b.category === "temperature");`,
  `export const f = (l: B[]) => l.find(({ category }) => category === "on_off_state");`,
  `export const g = (l: (B | null)[]) => l.every((b) => b?.category === "toggle_power");`,
  `export const h = (l: B[]) => l.some(({ category: c }) => c === "temperature");`,
  `export const e = (b: B) => b.category === "on_off_state";`,
].join("\n");

async function flagged(filePath: string) {
  const [result] = await new ESLint({ cwd: root }).lintText(LINES, { filePath });
  return result.messages.filter((m) => /Spec 266/.test(m.message)).map((m) => m.line);
}

describe("lint: local lookups, the core", () => {
  it("flags the lookups, not a test of one point nor another category", async () => {
    expect(await flagged("src/energy/fixture.ts")).toEqual([2, 3, 4, 6, 7]);
  }, 30_000);

  it("src/shared, where the rule lives, may", async () => {
    expect(await flagged("src/shared/fixture.ts")).toEqual([]);
  }, 30_000);
});
