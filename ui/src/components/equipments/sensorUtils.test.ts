import { describe, it, expect } from "vitest";
import { DoorClosed, DoorOpen } from "lucide-react";
import type { ReactElement } from "react";
import i18n from "../../i18n";
import {
  formatBooleanSensor,
  formatSensorValue,
  getAllBatteryBindings,
  getSensorBindings,
  getSensorCategoryIcon,
  getSensorCategoryLabel,
  contactIconState,
  isBooleanActive,
} from "./sensorUtils";
import { EMPTY } from "../../lib/format";
import type { DataBindingWithValue } from "../../types";

// Issue #325 — boolean-category sensor values arrive from integrations as
// booleans, ON/OFF strings (any case), 1/0, or OPEN/CLOSED for contacts.
// These pin the shared normalization authority used by both the desktop
// SensorValues and the mobile widget card.

const t = i18n.t.bind(i18n);

describe("isBooleanActive", () => {
  it("recognizes the boolean-ish active shapes on a motion sensor", () => {
    for (const v of [true, "ON", "on", 1, "1", "TRUE"]) {
      expect(isBooleanActive("motion", v), String(v)).toBe(true);
    }
    for (const v of [false, "OFF", "off", 0, "FALSE", "garbage", null, undefined]) {
      expect(isBooleanActive("motion", v), String(v)).toBe(false);
    }
  });

  it("applies the contact polarity (false/OFF/OPEN = open = active)", () => {
    for (const v of [false, "OFF", "off", 0, "OPEN", "open"]) {
      expect(isBooleanActive("contact_door", v), String(v)).toBe(true);
    }
    for (const v of [true, "ON", "CLOSED", "closed", 1, "garbage"]) {
      expect(isBooleanActive("contact_door", v), String(v)).toBe(false);
    }
  });
});

describe("formatBooleanSensor", () => {
  it("labels motion whatever the wire shape", () => {
    const detected = t("category.value.motion.detected") as string;
    const clear = t("category.value.motion.clear") as string;
    expect(formatBooleanSensor("motion", true, t)).toBe(detected);
    expect(formatBooleanSensor("motion", "on", t)).toBe(detected);
    expect(formatBooleanSensor("motion", 1, t)).toBe(detected);
    expect(formatBooleanSensor("motion", "OFF", t)).toBe(clear);
  });

  it("labels contacts with the open/closed polarity, incl. explicit OPEN/CLOSED strings", () => {
    const opened = t("controls.opened") as string;
    const closed = t("controls.closed") as string;
    expect(formatBooleanSensor("contact_door", false, t)).toBe(opened);
    expect(formatBooleanSensor("contact_door", "OPEN", t)).toBe(opened);
    expect(formatBooleanSensor("contact_door", "off", t)).toBe(opened);
    expect(formatBooleanSensor("contact_door", true, t)).toBe(closed);
    expect(formatBooleanSensor("contact_door", "CLOSED", t)).toBe(closed);
  });

  // #1631: a smoke sensor never heard from read "OK", like one that works.
  it.each(["smoke", "water_leak", "contact_door", "contact_window", "motion"] as const)(
    "never says a %s without a reading is at rest",
    (category) => {
      for (const v of [null, undefined, "", "unavailable"]) {
        expect(formatBooleanSensor(category, v, t), String(v)).toBe(EMPTY);
        expect(formatBooleanSensor(category, v), String(v)).toBe(EMPTY);
      }
      for (const v of [true, false, "ON", "off", 0, 1]) {
        expect(formatBooleanSensor(category, v, t), String(v)).not.toBe(EMPTY);
      }
    },
  );

  it("still says OK for a smoke and a leak sensor that reported none", () => {
    expect(formatBooleanSensor("smoke", false, t)).toBe(t("category.value.smoke.ok"));
    expect(formatBooleanSensor("water_leak", "OFF", t)).toBe(t("category.value.water_leak.ok"));
  });
});

// Spec 258: an annex's home battery is mirrored as a sensor.
describe("a mirrored home battery", () => {
  const bindings = [
    { id: "p", alias: "battery_power", category: "battery_power", value: -1140, unit: "W" },
    { id: "l", alias: "battery_level", category: "battery_level", value: 8, unit: "%" },
  ] as unknown as DataBindingWithValue[];

  it("shows its power and its level, with their names", () => {
    expect(getSensorBindings(bindings).map((b) => b.alias)).toEqual([
      "battery_power",
      "battery_level",
    ]);
    for (const b of bindings) {
      expect(getSensorCategoryLabel(b.category, t)).not.toBe(b.category);
      expect(formatSensorValue(b.value, b.unit, t)).toMatch(/\d/);
    }
  });

  it("never takes its level for a cell to replace", () => {
    expect(getAllBatteryBindings(bindings)).toEqual([]);
  });
});

describe("getSensorCategoryIcon (#1621)", () => {
  it.each([
    [false, DoorOpen],
    ["OPEN", DoorOpen],
    [true, DoorClosed],
    ["CLOSED", DoorClosed],
    [null, DoorOpen],
    ["unavailable", DoorOpen],
  ])("draws a contact at %s open unless it says closed (#1768)", (value, icon) => {
    for (const category of ["contact_door", "contact_window"] as const) {
      expect((getSensorCategoryIcon(category, value) as ReactElement).type).toBe(icon);
    }
  });
});

describe("contactIconState (#1768)", () => {
  const contact = (value: unknown) => ({ category: "contact_door", value });

  it("opens the opening drawing unless every contact says closed", () => {
    expect(contactIconState("contact_sensor", [contact(true)])).toEqual({ open: false });
    expect(contactIconState("contact_sensor", [contact(false)])).toEqual({ open: true });
    expect(contactIconState("contact_sensor", [contact(null)])).toEqual({ open: true });
    expect(contactIconState("contact_sensor", [contact(true), contact(null)])).toEqual({
      open: true,
    });
  });

  it("leaves another drawing, or a sensor without a contact, alone", () => {
    expect(contactIconState("motion_sensor", [contact(false)])).toEqual({});
    expect(contactIconState("contact_sensor", [{ category: "motion", value: true }])).toEqual({});
  });
});
