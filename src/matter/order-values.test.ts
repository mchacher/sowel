import { describe, it, expect } from "vitest";
import {
  gateHasStateSensor,
  isEligible,
  mirroredAliases,
  matterToSowelPosition,
  readCoverPosition,
  readGateState,
  readOnOff,
  resolveCover,
  resolveGate,
  resolveOnOff,
  sowelToMatterPosition,
} from "./order-values.js";

const order = (
  alias: string,
  type: string,
  category?: string,
  enumValues?: string[],
): Parameters<typeof resolveOnOff>[0][number] =>
  ({ alias, type, category, enumValues }) as Parameters<typeof resolveOnOff>[0][number];

describe("order-values (spec 236 FR4)", () => {
  describe("on/off", () => {
    it("a boolean `state` order without enumValues sends the strings ON / OFF, as the tile does", () => {
      const control = resolveOnOff([order("state", "boolean", "light_toggle")]);
      expect(control).toEqual({ alias: "state", onValue: "ON", offValue: "OFF" });
    });

    it("an enum `state` order [on, off] sends its own entries", () => {
      const control = resolveOnOff([order("state", "enum", "light_toggle", ["on", "off"])]);
      expect(control).toEqual({ alias: "state", onValue: "on", offValue: "off" });
    });

    it("a boolean order that is not aliased `state` takes true / false", () => {
      const control = resolveOnOff([order("power", "boolean", "toggle_power")]);
      expect(control).toEqual({ alias: "power", onValue: true, offValue: false });
    });

    it("resolves by category first, then by the alias `state`", () => {
      expect(resolveOnOff([order("state", "boolean")])?.alias).toBe("state");
      expect(
        resolveOnOff([order("state", "boolean"), order("relay", "boolean", "light_toggle")])?.alias,
      ).toBe("relay");
      expect(resolveOnOff([order("brightness", "number")])).toBeUndefined();
    });

    it("reads the state as the UI does: boolean, ON/OFF strings, 1/0; unknown otherwise", () => {
      const reading = (value: unknown) => [
        { alias: "state", category: "light_state" as const, value },
      ];
      expect(readOnOff(reading(true))).toBe(true);
      expect(readOnOff(reading("on"))).toBe(true);
      expect(readOnOff(reading(1))).toBe(true);
      expect(readOnOff(reading(false))).toBe(false);
      expect(readOnOff(reading("OFF"))).toBe(false);
      expect(readOnOff(reading(null))).toBeNull();
      expect(readOnOff([])).toBeNull();
    });
  });

  describe("covers", () => {
    it("takes the enumValues entries that match OPEN / CLOSE / STOP", () => {
      const cover = resolveCover([
        order("state", "enum", "shutter_move", ["open", "close", "stop"]),
      ]);
      expect(cover?.move.values).toEqual({ OPEN: "open", CLOSE: "close", STOP: "stop" });
    });

    it("falls back to the plain words when no enumValues are declared (STOP stays available)", () => {
      const cover = resolveCover([order("state", "enum", "shutter_move")]);
      expect(cover?.move.values).toEqual({ OPEN: "OPEN", CLOSE: "CLOSE", STOP: "STOP" });
    });

    it("a move order without STOP in its enumValues makes STOP unavailable", () => {
      const cover = resolveCover([order("state", "enum", "shutter_move", ["OPEN", "CLOSE"])]);
      expect(cover?.move.values.STOP).toBeUndefined();
    });

    it("finds the position order by category, then alias", () => {
      expect(
        resolveCover([
          order("state", "enum", "shutter_move"),
          order("pos", "number", "set_shutter_position"),
        ])?.positionAlias,
      ).toBe("pos");
      expect(
        resolveCover([order("state", "enum", "shutter_move"), order("position", "number")])
          ?.positionAlias,
      ).toBe("position");
      expect(resolveCover([order("state", "enum", "shutter_move")])?.positionAlias).toBeUndefined();
    });

    it("reads the position reported by the equipment", () => {
      expect(
        readCoverPosition([
          { alias: "position", category: "shutter_position" as const, value: 40 },
        ]),
      ).toBe(40);
      expect(
        readCoverPosition([
          { alias: "position", category: "shutter_position" as const, value: null },
        ]),
      ).toBeNull();
      expect(readCoverPosition([])).toBeNull();
    });
  });

  describe("position conversion (Sowel 100 = open, Matter 0 = open)", () => {
    it("Matter 2500 (25 % closed) is Sowel position 75", () => {
      expect(matterToSowelPosition(2500)).toBe(75);
    });
    it("covers the ends and rounds to a whole percent", () => {
      expect(matterToSowelPosition(0)).toBe(100);
      expect(matterToSowelPosition(10000)).toBe(0);
      expect(matterToSowelPosition(5049)).toBe(50);
      expect(matterToSowelPosition(5050)).toBe(49);
    });
    it("goes back the other way", () => {
      expect(sowelToMatterPosition(100)).toBe(0);
      expect(sowelToMatterPosition(0)).toBe(10000);
      expect(sowelToMatterPosition(75)).toBe(2500);
      expect(sowelToMatterPosition(250)).toBe(0);
    });
  });

  describe("gate", () => {
    it("a single-action trigger is an impulse and sends what the tile sends: null", () => {
      expect(resolveGate([order("command", "enum", "gate_trigger", ["pulse"])])).toEqual({
        mode: "impulse",
        alias: "command",
        value: null,
      });
      expect(resolveGate([order("command", "enum", "gate_trigger")])?.mode).toBe("impulse");
    });

    it("a trigger with several values is driven by its OPEN / CLOSE entries", () => {
      const gate = resolveGate([
        order("command", "enum", "gate_trigger", ["Open", "Close", "Stop"]),
      ]);
      expect(gate).toEqual({
        mode: "explicit",
        alias: "command",
        values: { OPEN: "Open", CLOSE: "Close", STOP: "Stop" },
      });
    });

    it("several values with neither OPEN nor CLOSE: not usable", () => {
      expect(resolveGate([order("command", "enum", "gate_trigger", ["a", "b"])])).toBeUndefined();
    });

    it("reads the derived gate state; anything else is unknown", () => {
      const state = (value: unknown) => [
        { alias: "state", category: "gate_state" as const, value },
      ];
      expect(readGateState(state("open"))).toBe("open");
      expect(readGateState(state("closed"))).toBe("closed");
      expect(readGateState(state("unknown"))).toBe("unknown");
      expect(readGateState([])).toBe("unknown");
    });

    it("a state sensor is a contact sensor or a reed switch, not the virtual reading", () => {
      const virtual = {
        alias: "state",
        category: "gate_state" as const,
        value: "unknown",
        deviceId: "",
      };
      expect(gateHasStateSensor([virtual])).toBe(false);
      expect(
        gateHasStateSensor([
          virtual,
          { alias: "c", category: "contact_door" as const, value: true, deviceId: "d" },
        ]),
      ).toBe(true);
      expect(
        gateHasStateSensor([
          { alias: "rs", category: "generic" as const, key: "RS1", value: 1, deviceId: "d" },
        ]),
      ).toBe(true);
    });
  });

  describe("eligibility", () => {
    it("a thermostat is never eligible", () => {
      expect(isEligible("thermostat", [order("state", "boolean", "light_toggle")], [])).toBe(false);
    });
    it("a shutter needs a move order", () => {
      expect(isEligible("shutter", [], [])).toBe(false);
      expect(isEligible("shutter", [order("state", "enum", "shutter_move")], [])).toBe(true);
    });
    it("an impulse gate needs a state sensor; an explicit one does not", () => {
      const impulse = [order("command", "enum", "gate_trigger", ["pulse"])];
      const explicit = [order("command", "enum", "gate_trigger", ["OPEN", "CLOSE"])];
      expect(isEligible("gate", impulse, [])).toBe(false);
      expect(
        isEligible("gate", impulse, [
          { alias: "c", category: "contact_door" as const, value: true, deviceId: "d" },
        ]),
      ).toBe(true);
      expect(isEligible("gate", explicit, [])).toBe(true);
    });
  });

  describe("mirrored aliases", () => {
    const reading = (alias: string, category?: string, key?: string) =>
      ({ alias, category, key: key ?? alias, value: null }) as Parameters<
        typeof mirroredAliases
      >[1][number];

    it("a light is mirrored from its state reading only", () => {
      const data = [reading("lqi"), reading("power", "power"), reading("on", "light_state")];
      expect([...mirroredAliases("light_onoff", data)]).toEqual(["on"]);
      expect([...mirroredAliases("switch", [reading("state")])]).toEqual(["state"]);
    });

    it("a cover is mirrored from its position reading only", () => {
      const data = [reading("battery"), reading("pos", "shutter_position")];
      expect([...mirroredAliases("shutter", data)]).toEqual(["pos"]);
      expect([...mirroredAliases("awning", [reading("position")])]).toEqual(["position"]);
    });

    it("a gate is mirrored from its derived state and from its sensors, not from signal reports", () => {
      const data = [
        reading("contact", "contact_door"),
        reading("rs1", undefined, "RS1"),
        reading("rssi"),
        reading("snr"),
      ];
      expect([...mirroredAliases("gate", data)].sort()).toEqual(["contact", "rs1", "state"]);
    });
  });
});
