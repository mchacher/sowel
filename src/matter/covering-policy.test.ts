import { describe, it, expect } from "vitest";
import { ImpulseGatePolicy, ShutterPolicy, gatePolicy } from "./covering-policy.js";
import type { CoverControl, GateControl, GateState } from "./order-values.js";

const OPEN = 0;
const CLOSED = 10000;

const withPosition: CoverControl = {
  move: { alias: "state", values: { OPEN: "OPEN", CLOSE: "CLOSE", STOP: "STOP" } },
  positionAlias: "position",
};
const withoutPosition: CoverControl = { move: withPosition.move };
const impulse: Extract<GateControl, { mode: "impulse" }> = {
  mode: "impulse",
  alias: "command",
  value: null,
};
const gateAt = (state: GateState, requireConfirmation = false) =>
  new ImpulseGatePolicy(impulse, { state, requireConfirmation });

describe("ShutterPolicy (spec 236 FR6)", () => {
  it("open, close and stop each become one order", () => {
    const policy = new ShutterPolicy(withPosition);
    expect(policy.decide({ kind: "open" })).toEqual({
      kind: "order",
      alias: "state",
      value: "OPEN",
    });
    expect(policy.decide({ kind: "close" })).toEqual({
      kind: "order",
      alias: "state",
      value: "CLOSE",
    });
    expect(policy.decide({ kind: "stop" })).toEqual({
      kind: "order",
      alias: "state",
      value: "STOP",
    });
  });

  it("stop is refused when the move order does not offer it", () => {
    const policy = new ShutterPolicy({
      move: { alias: "state", values: { OPEN: "OPEN", CLOSE: "CLOSE", STOP: undefined } },
    });
    expect(policy.decide({ kind: "stop" }).kind).toBe("refuse");
  });

  it("go to 50 % with a position order sends that position (Sowel scale)", () => {
    const policy = new ShutterPolicy(withPosition);
    expect(policy.decide({ kind: "goto", percent100ths: 5000 })).toEqual({
      kind: "order",
      alias: "position",
      value: 50,
    });
    expect(policy.decide({ kind: "goto", percent100ths: 2500 })).toMatchObject({ value: 75 });
  });

  it("go to 50 % without a position order is refused; 0 % opens and 100 % closes", () => {
    const policy = new ShutterPolicy(withoutPosition);
    expect(policy.decide({ kind: "goto", percent100ths: 5000 }).kind).toBe("refuse");
    expect(policy.decide({ kind: "goto", percent100ths: OPEN })).toMatchObject({ value: "OPEN" });
    expect(policy.decide({ kind: "goto", percent100ths: CLOSED })).toMatchObject({
      value: "CLOSE",
    });
  });

  it("blocks every way of opening, never closing, when told to (gate with confirmation)", () => {
    const policy = new ShutterPolicy(withPosition, { blockOpen: true });
    expect(policy.decide({ kind: "open" }).kind).toBe("refuse");
    expect(policy.decide({ kind: "goto", percent100ths: OPEN }).kind).toBe("refuse");
    expect(policy.decide({ kind: "close" }).kind).toBe("order");
  });
});

describe("ImpulseGatePolicy (spec 236 FR6)", () => {
  it("closed gate + open: exactly one impulse", () => {
    expect(gateAt("closed").decide({ kind: "open" })).toEqual({
      kind: "order",
      alias: "command",
      value: null,
    });
  });

  it("open gate + open: nothing to send, and it succeeds", () => {
    expect(gateAt("open").decide({ kind: "open" })).toEqual({ kind: "noop" });
    expect(gateAt("open").decide({ kind: "goto", percent100ths: OPEN })).toEqual({ kind: "noop" });
  });

  it("open gate + close: one impulse; closed gate + close: nothing", () => {
    expect(gateAt("open").decide({ kind: "close" }).kind).toBe("order");
    expect(gateAt("closed").decide({ kind: "close" })).toEqual({ kind: "noop" });
  });

  it("unknown state (moving, or no fresh reading): nothing is sent, failure", () => {
    expect(gateAt("unknown").decide({ kind: "open" }).kind).toBe("refuse");
    expect(gateAt("unknown").decide({ kind: "close" }).kind).toBe("refuse");
  });

  it("any other percentage, and stop, are refused: an impulse could reverse the gate", () => {
    expect(gateAt("closed").decide({ kind: "goto", percent100ths: 5000 }).kind).toBe("refuse");
    expect(gateAt("open").decide({ kind: "stop" }).kind).toBe("refuse");
  });

  it("with confirmation required, open is refused (even on a closed gate), close still works", () => {
    expect(gateAt("closed", true).decide({ kind: "open" }).kind).toBe("refuse");
    expect(gateAt("closed", true).decide({ kind: "goto", percent100ths: OPEN }).kind).toBe(
      "refuse",
    );
    expect(gateAt("open", true).decide({ kind: "close" }).kind).toBe("order");
  });
});

describe("gatePolicy", () => {
  it("a gate with OPEN / CLOSE values is handled like a shutter without position", () => {
    const policy = gatePolicy(
      {
        mode: "explicit",
        alias: "command",
        values: { OPEN: "Open", CLOSE: "Close", STOP: "Stop" },
      },
      { state: "unknown", requireConfirmation: false },
    );
    expect(policy.decide({ kind: "open" })).toEqual({
      kind: "order",
      alias: "command",
      value: "Open",
    });
    expect(policy.decide({ kind: "goto", percent100ths: 5000 }).kind).toBe("refuse");
  });

  it("an explicit gate under confirmation cannot be opened by voice either", () => {
    const policy = gatePolicy(
      {
        mode: "explicit",
        alias: "command",
        values: { OPEN: "Open", CLOSE: "Close", STOP: undefined },
      },
      { state: "closed", requireConfirmation: true },
    );
    expect(policy.decide({ kind: "open" }).kind).toBe("refuse");
    expect(policy.decide({ kind: "close" }).kind).toBe("order");
  });
});
