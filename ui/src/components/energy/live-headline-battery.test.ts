import { describe, expect, it } from "vitest";
import { liveHeadline } from "./live-headline";

// Spec 258 (FR8): the balance line of a house with a home battery.
describe("liveHeadline with a battery", () => {
  it("charging on the sun: the charge is not consumption", () => {
    const h = liveHeadline({ gridW: -780, solarW: 4215, batteryW: 1900 });
    expect(h).toMatchObject({ kind: "export", valueW: 780, consumptionW: 1535 });
    expect(h).toMatchObject({ solarPct: 100, batteryPct: null, chargeW: 1900 });
  });

  it("discharging: the battery's share is said, and the three add up", () => {
    const h = liveHeadline({ gridW: 910, solarW: 720, batteryW: -800 });
    expect(h).toMatchObject({ kind: "import", valueW: 910, consumptionW: 2430, chargeW: 0 });
    expect(h).toMatchObject({ solarPct: 30, batteryPct: 33 });
  });

  it("a night on the battery is self-powered, all of it from the battery", () => {
    const h = liveHeadline({ gridW: 12, solarW: 0, batteryW: -640 });
    expect(h).toMatchObject({ kind: "self", valueW: 652, solarPct: 0, batteryPct: 100 });
  });

  it("an evening on both: two shares that add up to 100", () => {
    const h = liveHeadline({ gridW: 12, solarW: 185, batteryW: -1140 });
    expect(h).toMatchObject({ kind: "self", solarPct: 14, batteryPct: 86 });
  });

  it("charging from the grid at night: an import, not the house's consumption", () => {
    const h = liveHeadline({ gridW: 2165, solarW: 0, batteryW: 1800 });
    expect(h).toMatchObject({ kind: "import", valueW: 2165, consumptionW: 365, chargeW: 1800 });
    expect(h).toMatchObject({ solarPct: null, batteryPct: null });
  });

  it("without panels: the balance is still stated, since the battery is a source", () => {
    expect(liveHeadline({ gridW: 5, solarW: null, batteryW: -400 })).toMatchObject({
      kind: "self",
      solarPct: 0,
      batteryPct: 100,
    });
    expect(liveHeadline({ gridW: 410, solarW: null, batteryW: 0 }).kind).toBe("import");
    // No battery, no panels: consumption alone, as before.
    expect(liveHeadline({ gridW: 410, solarW: null }).kind).toBe("consumption-only");
  });

  it("counts the grid as zero under 50 W, instead of 5 W", () => {
    for (const gridW of [-49, -6, 6, 49])
      expect(liveHeadline({ gridW, solarW: 900, batteryW: 300 }).kind, `${gridW}`).toBe("self");
    expect(liveHeadline({ gridW: 50, solarW: 900, batteryW: 300 }).kind).toBe("import");
    expect(liveHeadline({ gridW: -50, solarW: 900, batteryW: 300 }).kind).toBe("export");
    expect(liveHeadline({ gridW: 6, solarW: 900 }).kind).toBe("import");
    expect(liveHeadline({ gridW: -6, solarW: 900 }).kind).toBe("export");
  });

  it("shows the grid whatever its size when it is what the house runs on", () => {
    expect(liveHeadline({ gridW: 30, solarW: 0, batteryW: 0 })).toMatchObject({
      kind: "import",
      valueW: 30,
      solarPct: null,
    });
    // Dusk: 45 W bought beside 6 W of sun is not a house the sun covers.
    expect(liveHeadline({ gridW: 45, solarW: 6, batteryW: 0 })).toMatchObject({
      kind: "import",
      solarPct: 12,
    });
    expect(liveHeadline({ gridW: -30, solarW: 0, batteryW: 0 })).toMatchObject({
      kind: "export",
      valueW: 30,
      solarPct: null,
    });
  });

  it("claims no share while the battery is silent, and only states the grid", () => {
    const silent = { batteryW: 0, batterySilent: true };
    const none = { solarPct: null, batteryPct: null };
    expect(liveHeadline({ gridW: 12, solarW: 185, ...silent })).toMatchObject({
      kind: "unknown",
      ...none,
    });
    expect(liveHeadline({ gridW: 900, solarW: 300, ...silent })).toMatchObject({
      kind: "import",
      valueW: 900,
      ...none,
    });
    expect(liveHeadline({ gridW: -900, solarW: 2000, ...silent })).toMatchObject({
      kind: "export",
      valueW: 900,
      ...none,
    });
    // No main meter: a consumption without the battery is not one.
    expect(liveHeadline({ gridW: null, solarW: 600, ...silent }).kind).toBe("unknown");
  });

  it("never credits the sun with an export the battery makes at night", () => {
    const h = liveHeadline({ gridW: -1200, solarW: 0, batteryW: -2000 });
    expect(h).toMatchObject({ kind: "export", consumptionW: 800, solarPct: 0, batteryPct: 100 });
  });

  it("drops a battery share that rounds to 0 %", () => {
    expect(liveHeadline({ gridW: 0, solarW: 4000, batteryW: -8 })).toMatchObject({
      kind: "self",
      solarPct: 100,
      batteryPct: null,
    });
  });
});
