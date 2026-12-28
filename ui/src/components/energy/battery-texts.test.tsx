import { beforeEach, describe, expect, it, vi } from "vitest";

/** Spec 258: the battery's texts are a file of their own, loaded by each page
 *  that shows them. A page that forgets it reads « energy.fromBattery ». */
describe("the texts of the battery", () => {
  beforeEach(() => vi.resetModules());

  it.each([
    ["Consumption", () => import("./EnergyPage")],
    ["Production", () => import("./ProductionPage")],
    ["Costs", () => import("./BilanPage")],
    ["Live", () => import("./LiveEnergyPage")],
    ["arbitration", () => import("./ArbitrationSurface")],
    ["priority list", () => import("../settings/ArbiterSettings")],
  ])("come with the %s page", async (_name, load) => {
    const { default: i18n } = await import("../../i18n");
    // Not in the first load, or the check below would prove nothing.
    expect(i18n.exists("energy.fromBattery")).toBe(false);
    await load();
    expect(i18n.getFixedT("fr")("energy.fromBattery")).toBe("Depuis la batterie");
    expect(i18n.getFixedT("en")("energy.fromBattery")).toBe("From the battery");
  });
});
