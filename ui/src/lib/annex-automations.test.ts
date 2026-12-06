import { describe, it, expect } from "vitest";
import type { AnnexAutomations, AnnexRecipeInstance } from "../types";
import { activeModeNames, annexInstanceState, annexInstancesOfZone } from "./annex-automations";

const inst = (id: string, zoneId: string | null, over: Partial<AnnexRecipeInstance> = {}) => ({
  id,
  recipeId: "motion-light",
  recipeName: "Motion light",
  zoneId,
  enabled: true,
  error: null,
  ...over,
});

const automations: AnnexAutomations = {
  recipeInstances: [inst("a", "room"), inst("b", null), inst("c", "grafted")],
  modes: [
    { id: "m1", name: "Absent", active: false },
    { id: "m2", name: "Nuit", active: true },
    { id: "m3", name: "Hiver", active: true },
  ],
};

describe("annexInstancesOfZone", () => {
  it("lists a room's instances on the room, and those without a zone on the grafted zone", () => {
    expect(annexInstancesOfZone(automations, "room", "grafted").map((i) => i.id)).toEqual(["a"]);
    expect(annexInstancesOfZone(automations, "grafted", "grafted").map((i) => i.id)).toEqual([
      "b",
      "c",
    ]);
    expect(annexInstancesOfZone(automations, "other", "grafted")).toEqual([]);
    expect(annexInstancesOfZone(undefined, "room", "grafted")).toEqual([]);
  });

  it("never lists an instance without a zone when the grafted zone is unknown", () => {
    expect(annexInstancesOfZone(automations, "x", null).map((i) => i.id)).toEqual([]);
  });
});

describe("annexInstanceState", () => {
  it("is in error when the box reported one, else enabled or disabled", () => {
    expect(annexInstanceState(inst("a", null))).toBe("enabled");
    expect(annexInstanceState(inst("a", null, { enabled: false }))).toBe("disabled");
    expect(annexInstanceState(inst("a", null, { enabled: false, error: "Disabled: x" }))).toBe(
      "error",
    );
  });
});

describe("activeModeNames", () => {
  it("names the active modes in the box's order", () => {
    expect(activeModeNames(automations)).toEqual(["Nuit", "Hiver"]);
    expect(activeModeNames(undefined)).toEqual([]);
  });
});
