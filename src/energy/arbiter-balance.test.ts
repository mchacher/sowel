import { describe, expect, it } from "vitest";
import {
  availableAt,
  balanceOf,
  engageToleranceW,
  excusedImportW,
  takeFrom,
} from "./arbiter-balance.js";
import { homeBatteryIndex, isBelowHomeBattery } from "../shared/home-battery-rank.js";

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

describe("the battery's rank (spec 258)", () => {
  const isEv = (id: string) => id.startsWith("car");
  const below = (order: string[], load: string) => isBelowHomeBattery(order, "bat", load, isEv);

  it("follows the user's list", () => {
    expect(homeBatteryIndex(["heater", "bat", "car"], "bat", isEv)).toBe(1);
    expect(below(["car", "bat", "heater"], "car")).toBe(false);
    expect(below(["car", "bat", "heater"], "heater")).toBe(true);
    expect(below(["car", "bat"], "unlisted")).toBe(true);
  });

  it("defaults to just before the first charger, else last", () => {
    expect(homeBatteryIndex(["heater", "car1", "pump", "car2"], "bat", isEv)).toBe(1);
    expect(homeBatteryIndex(["heater", "pump"], "bat", isEv)).toBe(2);
    expect(homeBatteryIndex([], "bat", isEv)).toBe(0);
    expect(below(["heater", "car1", "pump"], "heater")).toBe(false);
    expect(below(["heater", "car1", "pump"], "pump")).toBe(true);
    expect(below(["heater", "pump"], "pump")).toBe(false);
  });

  it("places loads the list does not hold", () => {
    expect(below([], "heater")).toBe(false);
    expect(below([], "car")).toBe(true);
    // A placed battery at the end, or a charger in the list: the rest comes after.
    expect(below(["bat"], "heater")).toBe(true);
    expect(below(["heater", "car"], "pump")).toBe(true);
  });
});
