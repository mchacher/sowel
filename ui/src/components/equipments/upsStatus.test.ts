import { describe, it, expect } from "vitest";
import {
  formatRuntime,
  isOnBattery,
  upsIconState,
  upsSeverityOf,
  upsStatusKey,
  upsStatusOf,
} from "./upsStatus";
import type { EquipmentWithDetails } from "../../types";

function equipmentWith(bindings: { alias: string; category?: string; value?: unknown }[]) {
  return { dataBindings: bindings } as unknown as EquipmentWithDetails;
}

describe("upsStatusOf", () => {
  it("reads the status by category, whatever the plugin named the key", () => {
    const eq = equipmentWith([{ alias: "etat", category: "ups_status", value: "on_battery" }]);
    expect(upsStatusOf(eq)).toEqual({ status: "on_battery", raw: "on_battery" });
  });

  it("falls back to a conventional alias when the category is missing", () => {
    const eq = equipmentWith([{ alias: "status", value: "online" }]);
    expect(upsStatusOf(eq).status).toBe("online");
  });

  it("keeps an unknown value as raw rather than dropping it", () => {
    const eq = equipmentWith([{ alias: "status", category: "ups_status", value: "CAL" }]);
    expect(upsStatusOf(eq)).toEqual({ status: null, raw: "CAL" });
  });

  it("returns nothing when the UPS reports no status at all", () => {
    expect(upsStatusOf(equipmentWith([]))).toEqual({ status: null, raw: null });
    const empty = equipmentWith([{ alias: "status", category: "ups_status", value: "" }]);
    expect(upsStatusOf(empty)).toEqual({ status: null, raw: null });
  });
});

describe("upsSeverityOf", () => {
  it("maps each status to how loudly it should render", () => {
    expect(upsSeverityOf("online")).toBe("ok");
    expect(upsSeverityOf("on_battery")).toBe("warning");
    expect(upsSeverityOf("bypass")).toBe("warning");
    expect(upsSeverityOf("overload")).toBe("error");
    expect(upsSeverityOf("low_battery")).toBe("error");
    expect(upsSeverityOf("offline")).toBe("error");
  });

  it("renders an unrecognized status neutrally instead of alarming", () => {
    expect(upsSeverityOf(null)).toBe("unknown");
  });
});

describe("upsStatusKey", () => {
  it("keys off the status, with an explicit unknown label", () => {
    expect(upsStatusKey("low_battery")).toBe("equipments.ups.status.low_battery");
    expect(upsStatusKey(null)).toBe("equipments.ups.status.unknown");
  });
});

describe("isOnBattery", () => {
  it("is true only when the mains is gone", () => {
    expect(isOnBattery("on_battery")).toBe(true);
    expect(isOnBattery("low_battery")).toBe(true);
    expect(isOnBattery("online")).toBe(false);
    expect(isOnBattery("bypass")).toBe(false);
    expect(isOnBattery(null)).toBe(false);
  });
});

describe("formatRuntime", () => {
  // The spaces are U+202F in French, U+00A0 in English: compare them as spaces.
  const runtime = (v: unknown) => formatRuntime(v)?.replace(/[\u00A0\u202F]/g, " ");

  it("keeps seconds in the range where they matter", () => {
    expect(runtime(0)).toBe("0 s");
    expect(runtime(45)).toBe("45 s");
    expect(runtime(59)).toBe("59 s");
    expect(runtime(132)).toBe("2 min 12 s");
  });

  it("drops the seconds above ten minutes", () => {
    expect(runtime(60)).toBe("1 min");
    expect(runtime(3599)).toBe("59 min");
  });

  it("switches to hours above, zero-padding the minutes", () => {
    expect(runtime(3600)).toBe("1 h");
    expect(runtime(3912)).toBe("1 h 05");
    expect(runtime(7800)).toBe("2 h 10");
  });

  it("accepts a numeric string, since bound values are untyped", () => {
    expect(runtime("3312")).toBe("55 min");
  });

  it("returns nothing for a value that is not a duration", () => {
    expect(formatRuntime(undefined)).toBeNull();
    expect(formatRuntime(null)).toBeNull();
    expect(formatRuntime("n/a")).toBeNull();
    expect(formatRuntime(-1)).toBeNull();
  });
});

describe("upsIconState (spec 260)", () => {
  const status = (value: string) => ({ alias: "status", category: "ups_status", value });
  const charge = (value: unknown) => ({ alias: "charge", category: "battery", value });

  it("hands a drawn battery its level and its charge", () => {
    const eq = equipmentWith([status("online"), charge(62), { alias: "charging", value: true }]);
    expect(upsIconState(eq)).toEqual({
      chargePct: 62,
      charging: true,
      discharging: false,
      severity: "ok",
      on: true,
      currentA: null,
      ratedCurrentA: 100,
    });
  });

  it("lets the discharge win when the load is on the battery", () => {
    const eq = equipmentWith([
      status("on_battery"),
      charge(80),
      { alias: "charging", value: true },
    ]);
    expect(upsIconState(eq)).toMatchObject({ discharging: true, charging: false, on: true });
  });

  it("rests, with no level invented, when nothing is reported", () => {
    expect(upsIconState(equipmentWith([status("online")]))).toMatchObject({
      chargePct: null,
      charging: false,
      discharging: false,
      on: false,
    });
  });

  it("drops a charge that is not a number", () => {
    expect(upsIconState(equipmentWith([status("online"), charge("abc")])).chargePct).toBeNull();
  });

  it("keeps the tile's severity, a low battery still discharging", () => {
    expect(upsIconState(equipmentWith([status("low_battery"), charge(8)]))).toMatchObject({
      severity: "error",
      discharging: true,
    });
  });
});

describe("upsIconState — battery current (spec 260, FR6)", () => {
  const status = (value: string) => ({ alias: "status", category: "ups_status", value });
  const amps = (value: unknown) => ({ alias: "battery_current", category: "current", value });
  const flag = (value: boolean) => ({ alias: "charging", value });
  const rating = (alias: string, value: number) => ({ alias, value });

  it("charges on a positive current, scaled by the charge rating", () => {
    const eq = equipmentWith([
      status("online"),
      amps(12),
      rating("max_charge_current", 160),
      rating("max_discharge_current", 240),
    ]);
    expect(upsIconState(eq)).toMatchObject({
      charging: true,
      discharging: false,
      currentA: 12,
      ratedCurrentA: 160,
    });
  });

  it("discharges on a negative current on mains, whatever the flag says", () => {
    const eq = equipmentWith([
      status("online"),
      amps(-30),
      flag(true),
      rating("max_charge_current", 160),
      rating("max_discharge_current", 240),
    ]);
    expect(upsIconState(eq)).toMatchObject({
      discharging: true,
      charging: false,
      on: true,
      ratedCurrentA: 240,
    });
  });

  it("rests under 0.1 A either way, even with the charging flag up", () => {
    const eq = equipmentWith([status("online"), amps(0.05), flag(true)]);
    expect(upsIconState(eq)).toMatchObject({ charging: false, discharging: false, on: false });
  });

  it("lets the current win on battery: solar can still charge it", () => {
    const eq = equipmentWith([
      status("on_battery"),
      amps(5),
      rating("max_charge_current", 160),
      rating("max_discharge_current", 240),
    ]);
    expect(upsIconState(eq)).toMatchObject({
      charging: true,
      discharging: false,
      ratedCurrentA: 160,
    });
  });

  it("discharges on battery when no current is reported, on the discharge rating", () => {
    const eq = equipmentWith([status("on_battery"), rating("max_discharge_current", 240)]);
    expect(upsIconState(eq)).toMatchObject({ discharging: true, ratedCurrentA: 240 });
  });

  it("scales on 100 A when no usable rating is reported", () => {
    expect(upsIconState(equipmentWith([status("online"), amps(10)])).ratedCurrentA).toBe(100);
    const zero = equipmentWith([status("online"), amps(10), rating("max_charge_current", 0)]);
    expect(upsIconState(zero).ratedCurrentA).toBe(100);
  });

  it("reads no current from a value that is not a number", () => {
    expect(upsIconState(equipmentWith([status("online"), amps("n/a")])).currentA).toBeNull();
  });
});
