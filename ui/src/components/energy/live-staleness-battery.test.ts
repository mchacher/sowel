import { describe, expect, it } from "vitest";
import type { EquipmentWithDetails } from "../../types";
import { detectLiveStaleness } from "./live-staleness";

const NOW = Date.parse("2026-12-27T22:00:00Z");
const MIN = 60_000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function eq(
  type: string,
  value: unknown,
  ageMs: number,
  over: { budgetMs?: number; offlineSince?: string; alias?: string } = {},
): EquipmentWithDetails {
  const power = type === "home_battery" ? "battery_power" : "power";
  return {
    id: type,
    type,
    enabled: true,
    status: over.offlineSince ? "offline" : "online",
    statusReason: over.offlineSince ? { offlineSince: over.offlineSince } : undefined,
    dataBindings: [
      {
        alias: over.alias ?? power,
        category: power,
        value,
        lastUpdated: ago(ageMs),
        lastChanged: ago(ageMs),
        freshnessBudgetMs: over.budgetMs,
      },
    ],
  } as unknown as EquipmentWithDetails;
}
const battery = (...a: [unknown, number, Parameters<typeof eq>[3]?]) => eq("home_battery", ...a);
const judge = (b: EquipmentWithDetails) => detectLiveStaleness([], [], NOW, b);

// Spec 258: the battery is the third source of the banner.
describe("detectLiveStaleness with a home battery", () => {
  it("says nothing of a fresh battery, whatever its binding is called", () => {
    expect(judge(battery(-800, 20_000))).toEqual([]);
    expect(judge(battery(-800, 20 * MIN, { alias: "acPower" }))).toHaveLength(1);
  });

  it("dates a silent battery from its last reading, against its own budget", () => {
    const silent = battery(1900, 12 * MIN);
    expect(judge(silent)).toEqual([{ source: "battery", mode: "stale", since: ago(12 * MIN) }]);
    expect(judge(battery(1900, 12 * MIN, { budgetMs: 30 * MIN }))).toEqual([]);
    expect(judge(battery(1900, 3 * MIN, { budgetMs: 2 * MIN }))).toHaveLength(1);
  });

  it("takes 0 W no longer reported for silence", () => {
    expect(judge(battery(0, 5_000))).toEqual([]);
    expect(judge(battery(0, 9 * 60 * MIN))).toEqual([
      { source: "battery", mode: "stale", since: ago(9 * 60 * MIN) },
    ]);
  });

  it("does not call a battery charging at its limit frozen", () => {
    const steady = battery(2400, 20_000);
    steady.dataBindings[0].lastChanged = ago(3 * 60 * MIN);
    expect(judge(steady)).toEqual([]);
  });

  it("dates an offline battery from its device's drop, at 0 W too", () => {
    for (const w of [0, -500])
      expect(judge(battery(w, 5_000, { offlineSince: ago(20 * MIN) }))).toEqual([
        { source: "battery", mode: "offline", since: ago(20 * MIN) },
      ]);
  });

  it("says nothing of a battery that never reported, unless its device is offline", () => {
    expect(judge(battery(null, 60 * MIN))).toEqual([]);
    expect(judge(battery(null, 60 * MIN, { offlineSince: ago(20 * MIN) }))).toEqual([
      { source: "battery", mode: "offline", since: ago(20 * MIN) },
    ]);
  });

  it("judges the device that gives the power, not the whole equipment", () => {
    const lost = battery(1900, 5_000);
    lost.status = "degraded";
    lost.statusReason = { offlineSince: ago(MIN) } as never;
    expect(judge(lost)).toEqual([]);
    lost.dataBindings[0].deviceOffline = true;
    expect(judge(lost)).toEqual([{ source: "battery", mode: "offline", since: ago(MIN) }]);
  });

  it("says that the meters contradict it, not that it is late", () => {
    const lying = battery(1900, 5_000);
    lying.dataBindings[0].contradicted = true;
    expect(judge(lying)).toEqual([{ source: "battery", mode: "contradicted", since: ago(5_000) }]);
  });

  it("keeps the order of the pages: grid, battery, sun", () => {
    const late = 30 * MIN;
    const entries = detectLiveStaleness(
      [eq("main_energy_meter", 900, late)],
      [eq("energy_production_meter", 900, late)],
      NOW,
      battery(900, late),
    );
    expect(entries.map((e) => e.source)).toEqual(["grid", "battery", "solar"]);
  });
});
