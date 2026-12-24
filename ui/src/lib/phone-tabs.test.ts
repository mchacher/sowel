import { describe, expect, it } from "vitest";
import { phoneTabs } from "./phone-tabs";

describe("phoneTabs (spec 248)", () => {
  it.each([
    [{ energy: false, cameras: false }, ["dashboard", "home", "modes"]],
    [{ energy: true, cameras: false }, ["dashboard", "home", "energy", "modes"]],
    [{ energy: false, cameras: true }, ["dashboard", "home", "cameras", "modes"]],
    [{ energy: true, cameras: true }, ["dashboard", "home", "energy", "cameras"]],
  ])("%o", (house, tabs) => {
    expect(phoneTabs(house)).toEqual(tabs);
    // « Plus » is the fifth at most.
    expect(tabs.length).toBeLessThanOrEqual(4);
  });
});
