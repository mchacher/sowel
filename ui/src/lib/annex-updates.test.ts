import { describe, it, expect } from "vitest";
import type { Annex } from "../types";
import { annexUpdateCount, soliteUpdateCount, soliteUpdatePage } from "./annex-updates";

const base = {
  address: "http://192.168.1.42",
  updates: { software: null, recipes: [] },
} as unknown as Annex;

const withUpdates = {
  ...base,
  updates: {
    software: { latest: "0.13.0", releaseUrl: null },
    recipes: [
      { id: "motion-light", name: "Motion Light", version: "1.1.2", latestVersion: "1.2.0" },
    ],
  },
} as Annex;

describe("Solite updates (#1377)", () => {
  it("counts the software and each recipe", () => {
    expect(annexUpdateCount(base)).toBe(0);
    expect(annexUpdateCount(withUpdates)).toBe(2);
    expect(soliteUpdateCount([base, withUpdates, withUpdates])).toBe(4);
  });

  it("links to Solite's Version page, or its Plugins page for recipes", () => {
    expect(soliteUpdatePage(base, "software")).toBe("http://192.168.1.42/#/version");
    expect(soliteUpdatePage(base, "recipes")).toBe("http://192.168.1.42/#/plugins");
  });
});
