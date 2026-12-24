import { describe, it, expect } from "vitest";
import type { DataBindingWithValue } from "../types";
import { en, fr } from "../i18n/all-texts";
import {
  applianceExtras,
  applianceIsOn,
  applianceShownState,
  applianceState,
  applianceStateLabelKey,
  cyclePhase,
  cycleProgress,
  cycleRemaining,
} from "./appliance";
import { APPLIANCE_STATE_VALUES, CYCLE_PHASE_VALUES } from "./cycle-machine-contract";

function bindings(values: Record<string, unknown>): DataBindingWithValue[] {
  return Object.entries(values).map(
    ([alias, value]) => ({ alias, value }) as unknown as DataBindingWithValue,
  );
}

describe("applianceIsOn (spec 214)", () => {
  it("is on mid-cycle with plug watts, whatever the state says", () => {
    expect(applianceIsOn(bindings({ state: "running", power: 1900 }))).toBe(true);
    expect(applianceIsOn(bindings({ state: "finished", power: 5 }))).toBe(true);
  });

  it("is off when the plug reads 0 W, even on a resting SmartThings state", () => {
    expect(applianceIsOn(bindings({ state: "ready", power: 0 }))).toBe(false);
  });

  it("follows a boolean power first (a SmartThings washer switched off keeps `ready`)", () => {
    expect(applianceIsOn(bindings({ power: false, state: "ready" }))).toBe(false);
    expect(applianceIsOn(bindings({ power: true, state: "ready" }))).toBe(true);
  });

  it("follows the on/off reading before the watts of a plug (spec 246)", () => {
    expect(applianceIsOn(bindings({ on: false, power: 6, state: "ready" }))).toBe(false);
    expect(applianceIsOn(bindings({ on: true, power: 0 }))).toBe(true);
  });

  it("shows a machine that draws power without a state as on, not off", () => {
    expect(applianceShownState(bindings({ power: 2000 }))).toBe("on");
    expect(applianceStateLabelKey("on")).toBe("controls.on");
    expect(applianceShownState(bindings({ power: 0 }))).toBe("off");
    expect(applianceShownState(bindings({ power: 0, state: "running" }))).toBe("off");
  });

  it("falls back to the state without a power", () => {
    expect(applianceIsOn(bindings({ state: "running" }))).toBe(true);
    expect(applianceIsOn(bindings({ state: "off" }))).toBe(false);
    expect(applianceIsOn(bindings({ state: null }))).toBe(false);
    expect(applianceIsOn(bindings({}))).toBe(false);
  });

  it("reads a null state as no state", () => {
    expect(applianceState(bindings({ state: null, power: 6.5 }))).toBeNull();
  });
});

describe("applianceStateLabelKey", () => {
  it("labels the derived values, leaves unknown ones raw", () => {
    expect(applianceStateLabelKey("finished")).toBe("appliance.state.finished");
    expect(applianceStateLabelKey("ready")).toBe("appliance.state.ready");
    expect(applianceStateLabelKey("running")).toBe("common.running");
    expect(applianceStateLabelKey("delayWash")).toBeNull();
  });
});

describe("the cycle machine contract (spec 246)", () => {
  const b = (alias: string, category: string, value: unknown) =>
    ({ id: alias, alias, category, value }) as unknown as DataBindingWithValue;

  it("reads each point by its category, whatever it is called", () => {
    const miele = [
      b("status", "appliance_state", "running"),
      b("programPhase", "cycle_phase", "rinse"),
      b("done", "cycle_progress", 40),
      b("left", "cycle_remaining_time", 65),
    ];
    expect(applianceState(miele)).toBe("running");
    expect(cyclePhase(miele)).toBe("rinse");
    expect(cycleProgress(miele)).toBe(40);
    expect(cycleRemaining(miele)).toMatch(/^1\sh\s05$/);
  });

  it("still reads a SmartThings washer by the former names", () => {
    const washer = [
      b("state", "appliance_state", "running"),
      b("job_phase", "generic", "wash"),
      b("progress", "generic", 12),
      b("remaining_time", "generic", 30),
      b("remaining_time_str", "generic", "00:30"),
    ];
    expect(cyclePhase(washer)).toBe("wash");
    expect(cycleProgress(washer)).toBe(12);
    expect(cycleRemaining(washer)).toMatch(/^30\smin$/);
    // Read above, so not repeated among the other data.
    expect(applianceExtras(washer)).toEqual([]);
  });

  it("prefers the category to a maker point that has the former name", () => {
    expect(cycleProgress([b("progress", "generic", 1), b("done", "cycle_progress", 2)])).toBe(2);
  });

  it("keeps the state aliased `state` when a recipe and the machine both give one", () => {
    const both = [
      b("state_2", "appliance_state", "ready"),
      b("state", "appliance_state", "running"),
    ];
    expect(applianceState(both)).toBe("running");
  });

  it("shows no time left at 0, and the text of a machine that gives only that", () => {
    expect(cycleRemaining([b("left", "cycle_remaining_time", 0)])).toBeNull();
    expect(cycleRemaining([b("remaining_time_str", "generic", "00:30")])).toBe("00:30");
  });

  it("has a label in both languages for every state and phase", () => {
    for (const texts of [en, fr] as Record<string, string>[]) {
      for (const state of APPLIANCE_STATE_VALUES) {
        expect(texts[applianceStateLabelKey(state) ?? ""], state).toBeTruthy();
      }
      for (const phase of CYCLE_PHASE_VALUES.filter((p) => p !== "none")) {
        expect(texts[`appliance.phase.${phase}`], phase).toBeTruthy();
      }
    }
  });
});
