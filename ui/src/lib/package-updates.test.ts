import { describe, expect, it } from "vitest";
import type { PluginInfo } from "../types";
import { countUpdates, packageUpdates } from "./package-updates";

const pkg = (type: string | undefined, latestVersion?: string) =>
  ({ manifest: { id: `${type}`, type }, latestVersion }) as unknown as PluginInfo;

describe("package updates (spec 242)", () => {
  it("counts integrations and recipes apart, and each menu entry its own", () => {
    const counts = countUpdates([
      pkg("integration", "2.0.0"),
      pkg(undefined, "1.1.0"),
      pkg("recipe", "3.0.0"),
      pkg("recipe"),
    ]);
    expect(counts).toEqual({ integrations: 2, recipes: 1, total: 3 });
    expect(packageUpdates("/connections", counts)).toBe(2);
    expect(packageUpdates("/recipes", counts)).toBe(1);
    expect(packageUpdates("/devices", counts)).toBe(0);
  });
});
