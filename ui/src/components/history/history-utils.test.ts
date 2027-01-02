import { describe, it, expect } from "vitest";
import {
  axisForCategory,
  barUnits,
  booleanTickLabels,
  familiesCompatible,
  familyOf,
  hasEnvelope,
  isBooleanCategory,
  isCumulativeBarChart,
  isCumulativeChart,
  measurementUnits,
} from "./history-utils";

describe("isCumulativeBarChart", () => {
  it("routes energy bindings to the bar chart", () => {
    expect(isCumulativeBarChart("energy")).toBe(true);
  });

  it("routes all rain bindings to the bar chart (user preference)", () => {
    // Includes the bare `rain` alias (instantaneous mm/h) — kept as bars even
    // though it is conceptually a rate, on explicit user request.
    expect(isCumulativeBarChart("rain")).toBe(true);
  });

  it("routes other categories to the line chart by default", () => {
    expect(isCumulativeBarChart("temperature")).toBe(false);
    expect(isCumulativeBarChart("humidity")).toBe(false);
    expect(isCumulativeBarChart("pressure")).toBe(false);
    expect(isCumulativeBarChart("wind")).toBe(false);
  });
});

describe("familyOf", () => {
  it("classifies continuous measurements", () => {
    expect(familyOf("temperature")).toBe("measurements");
    expect(familyOf("humidity_outdoor")).toBe("measurements");
    expect(familyOf("pressure")).toBe("measurements");
    expect(familyOf("wind")).toBe("measurements");
    expect(familyOf("battery")).toBe("measurements");
  });

  it("classifies cumulative categories", () => {
    expect(familyOf("rain")).toBe("cumulative");
    expect(familyOf("energy")).toBe("cumulative");
  });

  it("classifies boolean/state categories", () => {
    expect(familyOf("motion")).toBe("states");
    expect(familyOf("contact_door")).toBe("states");
    expect(familyOf("water_leak")).toBe("states");
  });

  it("classifies strictly-binary actuator feedback as states (spec 144)", () => {
    expect(familyOf("on_off_state")).toBe("states");
    expect(familyOf("appliance_state")).toBe("states");
    // Spec 152 — the solar command channel state is a strictly-binary ON/OFF.
    expect(familyOf("solar_state")).toBe("states");
  });

  it("does NOT force cover/gate/lock onto the 0/1 state axis (they can be multi-value; #434 index-encodes them)", () => {
    // Excluded on purpose: a cover's OPEN/CLOSED/STOP is index 0/1/2, which a
    // two-label [0,1] axis would clip and mislabel. They chart as numeric.
    expect(familyOf("opening_state")).toBeNull();
    expect(familyOf("lock_state")).toBeNull();
  });

  it("returns null for unknown categories", () => {
    expect(familyOf("unknown_category")).toBeNull();
    expect(familyOf("setpoint")).toBeNull();
  });
});

describe("familiesCompatible", () => {
  it("lets measurements and states share a chart", () => {
    expect(familiesCompatible("measurements", "states")).toBe(true);
    expect(familiesCompatible("states", "measurements")).toBe(true);
  });

  it("lets cumulative series share a chart with measurements, not with states (spec 277)", () => {
    expect(familiesCompatible("cumulative", "measurements")).toBe(true);
    expect(familiesCompatible("measurements", "cumulative")).toBe(true);
    expect(familiesCompatible("cumulative", "cumulative")).toBe(true);
    expect(familiesCompatible("states", "cumulative")).toBe(false);
    expect(familiesCompatible("cumulative", "states")).toBe(false);
  });

  it("mixes an unclassified (null) category with anything: it is drawn as a measurement", () => {
    for (const family of ["measurements", "states", "cumulative", null] as const) {
      expect(familiesCompatible(null, family)).toBe(true);
      expect(familiesCompatible(family, null)).toBe(true);
    }
  });
});

describe("isCumulativeChart", () => {
  it("returns true when every series is cumulative", () => {
    expect(isCumulativeChart(["rain"])).toBe(true);
    expect(isCumulativeChart(["rain", "energy"])).toBe(true);
  });

  it("returns false when any series is non-cumulative", () => {
    expect(isCumulativeChart(["rain", "temperature"])).toBe(false);
    expect(isCumulativeChart(["temperature"])).toBe(false);
  });

  it("returns false for an empty list", () => {
    expect(isCumulativeChart([])).toBe(false);
  });
});

describe("hasEnvelope", () => {
  it("flags slow-moving continuous categories for the envelope", () => {
    expect(hasEnvelope("temperature")).toBe(true);
    expect(hasEnvelope("humidity")).toBe(true);
    expect(hasEnvelope("pressure")).toBe(true);
    expect(hasEnvelope("co2")).toBe(true);
  });

  it("excludes fast-varying or stepwise series from the envelope", () => {
    expect(hasEnvelope("wind")).toBe(false);
    expect(hasEnvelope("battery")).toBe(false);
    expect(hasEnvelope("voltage")).toBe(false);
  });
});

describe("enum cardinality (spec 213)", () => {
  const RUN_STATES = ["off", "ready", "running", "finished"];

  it("keeps a two-value or undeclared appliance_state on the 0/1 axis", () => {
    expect(familyOf("appliance_state")).toBe("states");
    expect(familyOf("appliance_state", ["ON", "OFF"])).toBe("states");
    expect(isBooleanCategory("appliance_state", ["ON", "OFF"])).toBe(true);
  });

  it("takes a four-value appliance_state off the 0/1 axis, like a cover", () => {
    expect(isBooleanCategory("appliance_state", RUN_STATES)).toBe(false);
    expect(familyOf("appliance_state", RUN_STATES)).toBeNull();
    expect(axisForCategory("appliance_state", ["W"], RUN_STATES)).toBe("left");
  });
});

describe("isBooleanCategory", () => {
  it("identifies state categories", () => {
    expect(isBooleanCategory("motion")).toBe(true);
    expect(isBooleanCategory("contact_door")).toBe(true);
    expect(isBooleanCategory("contact_window")).toBe(true);
    expect(isBooleanCategory("water_leak")).toBe(true);
    expect(isBooleanCategory("smoke")).toBe(true);
  });

  it("identifies actuator state categories (spec 144)", () => {
    expect(isBooleanCategory("on_off_state")).toBe(true);
    expect(isBooleanCategory("appliance_state")).toBe(true);
  });

  it("rejects non-state categories", () => {
    expect(isBooleanCategory("temperature")).toBe(false);
    expect(isBooleanCategory("rain")).toBe(false);
  });
});

describe("booleanTickLabels", () => {
  it("returns motion-specific labels", () => {
    expect(booleanTickLabels("motion")).toEqual([
      "analyse.bool.motion.off",
      "analyse.bool.motion.on",
    ]);
  });

  it("returns contact-specific labels for both door and window", () => {
    expect(booleanTickLabels("contact_door")).toEqual([
      "analyse.bool.contact.open",
      "analyse.bool.contact.closed",
    ]);
    expect(booleanTickLabels("contact_window")).toEqual([
      "analyse.bool.contact.open",
      "analyse.bool.contact.closed",
    ]);
  });

  it("returns leak-specific labels", () => {
    expect(booleanTickLabels("water_leak")).toEqual([
      "analyse.bool.leak.dry",
      "analyse.bool.leak.wet",
    ]);
  });

  it("returns smoke-specific labels", () => {
    expect(booleanTickLabels("smoke")).toEqual([
      "analyse.bool.smoke.clear",
      "analyse.bool.smoke.detected",
    ]);
  });

  it("returns power labels for actuator feedback (spec 144)", () => {
    expect(booleanTickLabels("on_off_state")).toEqual([
      "analyse.bool.power.off",
      "analyse.bool.power.on",
    ]);
    expect(booleanTickLabels("appliance_state")).toEqual([
      "analyse.bool.power.off",
      "analyse.bool.power.on",
    ]);
    // Spec 152 — solar channel state uses the same ON/OFF power labels.
    expect(booleanTickLabels("solar_state")).toEqual([
      "analyse.bool.power.off",
      "analyse.bool.power.on",
    ]);
  });

  it("falls back to generic on/off for unsupported categories", () => {
    expect(booleanTickLabels("unknown")).toEqual([
      "analyse.bool.generic.off",
      "analyse.bool.generic.on",
    ]);
  });
});

describe("measurementUnits", () => {
  it("lists the distinct quantities in insertion order", () => {
    expect(measurementUnits(["temperature", "humidity"])).toEqual(["°C", "%"]);
    // Spec 245 — every temperature shares one axis, whatever it measures.
    expect(
      measurementUnits(["temperature", "temperature_water", "temperature_other", "humidity_soil"]),
    ).toEqual(["°C", "%"]);
    expect(measurementUnits(["humidity", "temperature"])).toEqual(["%", "°C"]);
  });

  it("groups same-unit categories together", () => {
    // Two temperatures compare directly — one scale, not two.
    expect(measurementUnits(["temperature", "temperature_outdoor"])).toEqual(["°C"]);
    // Humidity and battery are both percentages.
    expect(measurementUnits(["humidity", "battery"])).toEqual(["%"]);
  });

  it("ignores state categories — they own the [0, 1] axis", () => {
    expect(measurementUnits(["temperature", "on_off_state", "motion"])).toEqual(["°C"]);
  });

  it("treats categories with no declared unit as one unitless quantity", () => {
    expect(measurementUnits(["opening_state", "lock_state"])).toEqual([""]);
  });
});

describe("axisForCategory", () => {
  it("puts the second quantity on the right axis", () => {
    const units = measurementUnits(["temperature", "humidity"]);
    expect(axisForCategory("temperature", units)).toBe("left");
    expect(axisForCategory("humidity", units)).toBe("right");
  });

  it("keeps same-unit series on the same axis", () => {
    const units = measurementUnits(["humidity", "temperature"]);
    expect(axisForCategory("humidity", units)).toBe("left");
    expect(axisForCategory("battery", units)).toBe("left"); // also "%"
    expect(axisForCategory("temperature", units)).toBe("right");
  });

  it("shares the left axis below and above two quantities", () => {
    expect(axisForCategory("temperature", measurementUnits(["temperature"]))).toBe("left");
    const three = measurementUnits(["temperature", "humidity", "pressure"]);
    expect(axisForCategory("temperature", three)).toBe("left");
    expect(axisForCategory("humidity", three)).toBe("left");
    expect(axisForCategory("pressure", three)).toBe("left");
  });

  it("puts the bars on an axis per unit, and leaves the curves' axes alone (spec 277)", () => {
    const categories = ["rain", "temperature", "energy", "rain"];
    expect(barUnits(categories)).toEqual(["mm", "Wh"]);
    const units = measurementUnits(categories);
    expect(units).toEqual(["°C"]);
    expect(axisForCategory("rain", units)).toBe("bars:mm");
    expect(axisForCategory("energy", units)).toBe("bars:Wh");
    expect(axisForCategory("temperature", units)).toBe("left");
  });

  it("routes state categories to their own axis whatever the units", () => {
    expect(axisForCategory("on_off_state", measurementUnits(["temperature", "humidity"]))).toBe(
      "state",
    );
    expect(axisForCategory("motion", [])).toBe("state");
  });
});
