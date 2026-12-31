import { describe, expect, it } from "vitest";
import { powerLimits, SetpointPlanner, type SetpointInput } from "./battery-setpoint.js";

const INPUT: SetpointInput = {
  now: 0,
  currentW: 0,
  limits: { minW: -900, maxW: 2400 },
  level: 50,
  minLevel: 10,
  offPeak: false,
};
/** What it asks after one balance, held long enough. */
const after = (balanceW: number, input: Partial<SetpointInput> = {}) => {
  const planner = new SetpointPlanner();
  planner.observe(0, balanceW);
  return planner.next({ ...INPUT, ...input });
};

describe("powerLimits", () => {
  it.each([
    [
      "the battery's",
      { maxDischargeW: null, maxChargeW: null },
      { min: -900, max: 2400 },
      -900,
      2400,
    ],
    [
      "the owner's, lower",
      { maxDischargeW: 400, maxChargeW: 300 },
      { min: -900, max: 2400 },
      -400,
      300,
    ],
    [
      "the battery's, lower",
      { maxDischargeW: 3000, maxChargeW: 3000 },
      { min: -900, max: 2400 },
      -900,
      2400,
    ],
    ["a battery that gives none", { maxDischargeW: 400, maxChargeW: 300 }, {}, 0, 0],
    [
      "a battery that only charges",
      { maxDischargeW: 400, maxChargeW: 300 },
      { min: 100, max: 800 },
      0,
      300,
    ],
  ])("%s", (_name, owner, battery, minW, maxW) => {
    const limits = powerLimits(owner, battery);
    expect(limits).toEqual({ minW, maxW });
    expect(Object.is(limits.minW, -0)).toBe(false);
  });
});

describe("its cells (spec 275)", () => {
  it.each([
    ["limit nothing", null, 50, -685, "following"],
    ["allow more than the need", 700, 50, -685, "following"],
    ["allow less", 450, 50, -450, "nearly-empty"],
    ["allow nothing", 0, 50, 0, "low-voltage"],
    ["and the minimum level, which speaks first", 0, 9, 0, "min-level"],
  ])("%s", (_name, cellsW, level, setpointW, reason) => {
    const plan = after(-700, { cellsW, level });
    expect(plan).toEqual({ setpointW, reason });
    expect(Object.is(plan.setpointW, -0)).toBe(false);
  });

  it("never hold back a charge", () => {
    expect(after(800, { cellsW: 0 })).toEqual({ setpointW: 815, reason: "following" });
  });
});

describe("the power asked (FR2)", () => {
  it.each([
    ["a need under the maximum", -700, -685],
    ["a need over it", -3000, -900],
    ["a small import is left", -100, -85],
    ["the sun", 800, 815],
    ["more sun than it takes", 5000, 2400],
    ["not worth a start, need", -60, 0],
    ["not worth a start, sun", 30, 0],
    ["a start", -66, -51],
    ["nothing", 0, 0],
  ])("%s: %s W left by the sun, %s W asked", (_name, balance, setpointW) => {
    const plan = after(balance);
    expect(plan).toEqual({ setpointW, reason: "following" });
    expect(Object.is(plan.setpointW, -0)).toBe(false);
  });

  it.each([
    ["20 W more", -735, -700, -700],
    ["20 W less", -695, -700, -700],
    ["30 W less", -685, -700, -670],
    ["under 50 W in motion", -55, -100, -40],
    ["under 25 W it stops", -30, -100, 0],
    ["from charge to a small need", -55, 300, 0],
  ])("in motion, %s", (_name, balance, currentW, setpointW) => {
    expect(after(balance, { currentW }).setpointW).toBe(setpointW);
  });

  it("goes down at once, and up to the smallest need of the last 20 s", () => {
    const planner = new SetpointPlanner();
    const at = (s: number, balance: number, currentW: number) => {
      planner.observe(s * 1000, balance);
      return planner.next({ ...INPUT, now: s * 1000, currentW }).setpointW;
    };
    expect(at(0, -300, 0)).toBe(-285);
    expect(at(5, -800, -285)).toBe(-285);
    expect(at(10, -600, -285)).toBe(-285);
    expect(at(21, -700, -285)).toBe(-585);
    expect(at(22, -100, -585)).toBe(-85);
    expect(at(23, 400, -85)).toBe(0);
    // Both signs within 20 s: at rest.
    expect(at(30, 400, 0)).toBe(0);
    expect(at(44, 400, 0)).toBe(415);
  });

  it("follows the sun both ways once it charges, not from rest", () => {
    const planner = new SetpointPlanner();
    const at = (s: number, balance: number, currentW: number, gridW: number | null = null) => {
      planner.observe(s * 1000, balance);
      return planner.next({ ...INPUT, now: s * 1000, currentW, gridW }).setpointW;
    };
    expect(at(0, 300, 0)).toBe(315);
    expect(at(5, 1500, 0)).toBe(315); // From rest: the smallest of the last 20 s.
    expect(at(10, 1500, 315)).toBe(1515);
    expect(at(15, 700, 1515)).toBe(715);
    expect(at(20, 1900, 715)).toBe(1915);
    expect(at(25, -400, 1915)).toBe(0);
    expect(at(30, 1900, 0)).toBe(0);
    // It stops giving, and starts to charge only later.
    expect(at(35, 1900, -300)).toBe(0);
  });

  it("does not follow what it buys: the house stays within its supply", () => {
    const planner = new SetpointPlanner();
    planner.observe(0, -6500);
    planner.observe(5_000, -500);
    const input = { ...INPUT, now: 5_000, currentW: 700, gridW: 7200 };
    expect(planner.next(input)).toEqual({ setpointW: 700, reason: "full-charge" });
    expect(planner.next({ ...input, now: 20_001 }).setpointW).toBe(2400);
  });

  it("keeps the last need when no other came for a while", () => {
    const planner = new SetpointPlanner();
    planner.observe(0, -300);
    expect(planner.next({ ...INPUT, now: 55_000, currentW: -285 }).setpointW).toBe(-285);
  });

  it("without a balance yet, keeps the power, within the limits", () => {
    const planner = new SetpointPlanner();
    expect(planner.next({ ...INPUT, currentW: -500 }).setpointW).toBe(-500);
    const limits = { minW: -490, maxW: 0 };
    expect(planner.next({ ...INPUT, currentW: -500, limits }).setpointW).toBe(-490);
  });

  it("obeys a lowered maximum to the watt, under the dead band too", () => {
    const limits = { minW: -890, maxW: 2400 };
    expect(after(-3000, { currentW: -900, limits }).setpointW).toBe(-890);
  });
});

describe("when it does not discharge (FR3)", () => {
  it.each([
    ["off-peak", { offPeak: true }, "peak-only"],
    ["at the minimum level", { level: 10 }, "min-level"],
    ["both", { offPeak: true, level: 9 }, "min-level"],
  ])("%s: rest, and the sun still charges", (_name, input, reason) => {
    expect(after(-700, { ...input, currentW: -300 })).toEqual({ setpointW: 0, reason });
    expect(after(700, input)).toEqual({ setpointW: 715, reason: "following" });
  });

  it("starts again 3 points above the minimum level", () => {
    const planner = new SetpointPlanner();
    planner.observe(0, -700);
    const at = (level: number) => planner.next({ ...INPUT, level }).setpointW;
    expect([11, 10, 11, 12, 13, 11, 10, 12].map(at)).toEqual([-685, 0, 0, 0, -685, -685, 0, 0]);
  });
});
