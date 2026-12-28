import { describe, expect, it } from "vitest";
import {
  availableAt,
  balanceOf,
  engageToleranceW,
  excusedImportW,
  takeFrom,
} from "./arbiter-balance.js";
import {
  arbiterOrder,
  findHomeBattery,
  isBelowHomeBattery,
  parseArbiterPriority,
  rankedLoads,
} from "../shared/home-battery-rank.js";

describe("arbiter balance (spec 258)", () => {
  it("is the export without a battery, on both sides", () => {
    expect(balanceOf(-1500, null)).toMatchObject({ balanceW: 1500, aboveW: 1500, belowW: 1500 });
    expect(balanceOf(400, null)).toMatchObject({ balanceW: -400, aboveW: -400, belowW: -400 });
  });

  it.each([
    // grid, battery, balance, below
    ["charging, nothing exported", 0, 2000, 2000, 0],
    ["charging at its maximum, the rest exported", -1000, 2000, 3000, 1000],
    ["discharging for the house", 0, -1500, -1500, -1500],
    ["discharging and importing", 500, -3000, -3500, -3500],
    ["charging from the grid at night", 2300, 2000, -300, -2300],
    ["full, exporting", -3000, 0, 3000, 3000],
  ])("%s", (_name, gridW, batteryW, balanceW, belowW) => {
    expect(balanceOf(gridW, batteryW)).toMatchObject({ balanceW, aboveW: balanceW, belowW });
  });

  it("takes a grant from both sides", () => {
    const { aboveW, belowW } = balanceOf(-1000, 2000);
    const headroom = { aboveW, belowW };
    takeFrom(headroom, 1500);
    expect(availableAt("above", headroom)).toBe(1500);
    expect(availableAt("below", headroom)).toBe(-500);
  });

  it("excuses a tolerated import, never a discharge", () => {
    expect(excusedImportW(balanceOf(300, null), 800)).toBe(800);
    expect(excusedImportW(balanceOf(300, 0), 800)).toBe(300);
    expect(excusedImportW(balanceOf(1200, 0), 800)).toBe(800);
    expect(excusedImportW(balanceOf(0, -700), 800)).toBe(0);
    expect(excusedImportW(balanceOf(-50, -700), 800)).toBe(0);
    expect(engageToleranceW(false, 800)).toBe(800);
    expect(engageToleranceW(true, 800)).toBe(0);
  });
});

describe("the shared order (spec 258)", () => {
  it("is built from the equipments, the same way for everybody", () => {
    const equipments = [
      { id: "old", type: "home_battery", enabled: false },
      { id: "bat", type: "home_battery", enabled: true },
      { id: "car", type: "ev_charger", enabled: true, energyProfile: {} },
      { id: "lamp", type: "light_onoff", enabled: true },
      { id: "heater", type: "water_heater", enabled: true, energyProfile: {} },
    ];
    expect(findHomeBattery(equipments)?.id).toBe("bat");
    expect(findHomeBattery(equipments.slice(2))).toBeNull();
    expect(rankedLoads(equipments)).toEqual([
      { id: "car", isEvCharger: true },
      { id: "heater", isEvCharger: false },
    ]);
  });

  it("reads the priority setting, and says when it is not JSON", () => {
    expect(parseArbiterPriority('["a",1,"b"]')).toEqual(["a", "b"]);
    expect(parseArbiterPriority('{"a":1}')).toEqual([]);
    expect(parseArbiterPriority(undefined)).toEqual([]);
    expect(parseArbiterPriority("")).toEqual([]);
    expect(parseArbiterPriority("[oops")).toBeNull();
  });

  const load = (id: string) => ({ id, isEvCharger: id.startsWith("car") });
  const order = (priority: string[], loads: string[], battery: string | null = "bat") =>
    arbiterOrder(priority, loads.map(load), battery);

  it("follows the user's list, unlisted loads last", () => {
    expect(order(["car", "bat", "heater"], ["heater", "car", "pump"])).toEqual([
      "car",
      "bat",
      "heater",
      "pump",
    ]);
  });

  it("puts a battery nobody placed just before the car, after the other devices", () => {
    expect(order(["heater", "car1", "pump"], ["car1", "heater", "pump"])).toEqual([
      "heater",
      "bat",
      "car1",
      "pump",
    ]);
    expect(order(["pump"], ["car", "heater", "pump"])).toEqual(["pump", "heater", "bat", "car"]);
    expect(order(["car1"], ["car1", "car2", "heater"])).toEqual(["heater", "bat", "car1", "car2"]);
    expect(order([], ["heater"])).toEqual(["heater", "bat"]);
    expect(order([], [])).toEqual(["bat"]);
  });

  it("is the user's list, then the others, without a battery", () => {
    expect(order(["pump", "gone"], ["car", "heater", "pump"], null)).toEqual([
      "pump",
      "gone",
      "car",
      "heater",
    ]);
  });

  it("ranks a load the order does not hold below the battery", () => {
    expect(isBelowHomeBattery(["heater", "bat"], "bat", "unknown")).toBe(true);
  });

  /** Mulberry32: a failure names its seed. */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const shuffled = (ids: string[], r: () => number) =>
    ids
      .map((id) => ({ id, at: r() }))
      .sort((a, b) => a.at - b.at)
      .map((x) => x.id);

  it("shows what is decided, and saving it moves nobody, on random lists", () => {
    for (let seed = 1; seed <= 5000; seed += 1) {
      const r = random(seed);
      const loads = shuffled(["heater", "pump", "vmc", "car1", "car2"], r).filter(() => r() < 0.8);
      const stored = shuffled([...loads, "gone", "car-gone", "bat"], r).filter(() => r() < 0.6);
      const engine = order(stored, loads);
      // The card knows the declared loads only, and stores what it shows.
      const known = (id: string) => id === "bat" || loads.includes(id);
      const shown = order(stored.filter(known), loads);
      const where = `seed ${seed}: ${JSON.stringify({ stored, loads })}`;
      expect(engine.filter(known), where).toEqual(shown);
      expect(order(shown, loads), where).toEqual(shown);
      expect([...shown].sort(), where).toEqual([...loads, "bat"].sort());
      const listed = stored.filter(known);
      expect(
        shown.filter((id) => listed.includes(id)),
        where,
      ).toEqual(listed);
      for (const id of loads.filter((l) => !stored.includes(l))) {
        const below = stored.includes("bat") || id.startsWith("car");
        expect(isBelowHomeBattery(engine, "bat", id), `${where} ${id}`).toBe(below);
      }
    }
  });
});
