import { describe, it, expect } from "vitest";
import {
  gateHasStateSensor,
  readCoverPosition,
  readGateState,
  readOnOff,
  resolveCover,
  resolveGate,
  resolveOnOff,
} from "./order-values.js";

const order = (
  alias: string,
  type: string,
  category?: string,
  enumValues?: string[],
): Parameters<typeof resolveOnOff>[0][number] =>
  ({ alias, type, category, enumValues }) as Parameters<typeof resolveOnOff>[0][number];

describe("order-values (spec 239)", () => {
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
});
