import { describe, expect, it } from "vitest";
import { compare, type Expected } from "./compare.js";

const day = (facts: object) =>
  new Map(Object.entries(facts).map(([path, value]) => [path, JSON.stringify(value)]));

const PUMP = {
  "on > equipment pump > type": "pool_heat_pump",
  "on > equipment pump > data > water > type": "number",
  "on > equipment pump > data > water > category": "pool_water_temperature",
  "on > equipment pump > data > water > value": 26,
  "device pump > data > water > type": "number",
  "device pump > data > water > category": "pool_water_temperature",
};
const RENAMED = {
  ...PUMP,
  "on > equipment pump > data > water > category": "temperature_water",
  "device pump > data > water > category": "temperature_water",
};
const expected: Expected = {
  since: "1.0.0",
  renames: [{ kind: "data", from: "pool_water_temperature", to: "temperature_water" }],
  allowed: [],
};
const paths = (before: object, after: object, table = expected, back = false) =>
  compare(day(before), day(after), table, { back }).differences.map((d) => d.path);

describe("the comparison of the upgrade trial", () => {
  it("accepts an announced rename, done everywhere", () => {
    expect(paths(PUMP, RENAMED)).toEqual([]);
  });

  it("refuses a rename nobody announced", () => {
    expect(paths(PUMP, RENAMED, { ...expected, renames: [] })).toHaveLength(2);
  });

  it("refuses an announced rename left out somewhere", () => {
    const path = "device pump > data > water > category";
    expect(paths(PUMP, { ...RENAMED, [path]: "pool_water_temperature" })).toEqual([path]);
  });

  it("limits a rename to the types it names, and tells the ones never met", () => {
    const renames = [{ ...expected.renames[0], on: "equipment" as const, types: ["door"] }];
    const verdict = compare(day(PUMP), day(PUMP), { ...expected, renames });
    expect(verdict.differences).toEqual([]);
    expect(verdict.unmet).toEqual(renames);
  });

  it("refuses another value, and a value that is gone", () => {
    const path = "on > equipment pump > data > water > value";
    expect(paths(PUMP, { ...RENAMED, [path]: 7 })).toEqual([path]);
    expect(paths(PUMP, { ...RENAMED, [path]: undefined })).toEqual([path]);
  });

  it("lets the API answer more, never a device receive more", () => {
    const before = { "on > zone Garden > lights": 1, "zone order > Garden > close > shutter": 1 };
    const field = { ...before, "on > zone Garden > covers": 1 };
    const order = { ...before, "zone order > Garden > close > pool cover": 1 };
    expect(paths(before, field)).toEqual([]);
    expect(paths(before, order)).toEqual(["zone order > Garden > close > pool cover"]);
  });

  it("on the old version again, lets the new names stay and nothing else", () => {
    const path = "on > equipment pump > data > water > value";
    expect(paths(PUMP, { ...RENAMED, [path]: 7 }, expected, true)).toEqual([path]);
  });

  it("allows a difference on the types and for the value it names", () => {
    const stale = "on > equipment pump > stale > voltage";
    const rule = { path: "> stale > voltage$", types: ["pool_heat_pump"], after: null, why: "" };
    const allowing = (allowed: Expected["allowed"], before: object, after: object) =>
      paths(before, after, { ...expected, renames: [], allowed });
    expect(allowing([rule], { ...PUMP, [stale]: true }, PUMP)).toEqual([]);
    expect(allowing([rule], PUMP, { ...PUMP, [stale]: true })).toEqual([stale]);
    expect(allowing([{ ...rule, types: ["door"] }], { ...PUMP, [stale]: true }, PUMP)).toEqual([
      stale,
    ]);
  });

  it("allows a difference in the case and between the values it names", () => {
    const path = "on > equipment pump > data > water > value";
    const relay = "on > equipment pump > data > relay > value";
    const rule = { path: "> water > value$", when: { "data > relay > value": false }, why: "" };
    const lost = (state: boolean, more = {}) =>
      paths(
        { ...PUMP, [relay]: state },
        { ...PUMP, [relay]: state, [path]: null },
        { ...expected, renames: [], allowed: [{ ...rule, ...more }] },
      );
    expect(lost(false)).toEqual([]);
    expect(lost(true)).toEqual([path]);
    expect(lost(false, { before: "26", after: "null" })).toEqual([]);
    expect(lost(false, { before: "26", after: "24" })).toEqual([path]);
    expect(lost(false, { before: "24" })).toEqual([path]);
  });

  it("allows a difference on the way back only, when it says so", () => {
    const table = { ...expected, renames: [], allowed: [{ path: "^error", back: true, why: "" }] };
    const after = { ...PUMP, "error > recipe": "logged" };
    expect(paths(PUMP, after, table)).toEqual(["error > recipe"]);
    expect(paths(PUMP, after, table, true)).toEqual([]);
  });
});
