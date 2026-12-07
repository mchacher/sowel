import { describe, expect, it } from "vitest";
import {
  aggregateBands,
  aggregateCurves,
  bandIntervals,
  buildRoomLanes,
  gapSplit,
  valueAtCursor,
  type BandLane,
  type Point,
} from "./room-lanes";
import type {
  DataCategory,
  DataType,
  EquipmentType,
  ZoneHistoryResult,
  ZoneHistorySeries,
} from "../../types";

const T0 = Date.parse("2026-12-07T00:00:00Z");
const MIN = 60_000;
const iso = (m: number) => new Date(T0 + m * MIN).toISOString();

function series(
  name: string,
  category: DataCategory,
  pts: [number, number][],
  opts: { type?: EquipmentType; dataType?: DataType; enumValues?: string[] } = {},
): ZoneHistorySeries {
  return {
    equipmentId: `eq-${name}`,
    equipmentName: name,
    equipmentType: opts.type ?? "sensor",
    alias: category,
    category,
    dataType: opts.dataType ?? "number",
    enumValues: opts.enumValues ?? null,
    unit: null,
    points: pts.map(([m, value]) => ({ time: iso(m), value })),
  };
}

function result(s: ZoneHistorySeries[], resolution: "raw" | "1h" = "raw"): ZoneHistoryResult {
  return {
    zoneId: "z",
    from: iso(0),
    to: iso(1440),
    resolution,
    nights: [],
    offline: [],
    series: s,
  };
}

const band = (s: ZoneHistorySeries): BandLane => ({
  kind: "band",
  id: s.equipmentId,
  name: s.equipmentName,
  ...bandIntervals(s),
});

describe("buildRoomLanes", () => {
  const mixed = [
    series("Volet", "shutter_position", [
      [0, 100],
      [1440, 100],
    ]),
    series(
      "PIR",
      "motion",
      [
        [0, 0],
        [1440, 0],
      ],
      { dataType: "boolean" },
    ),
    series(
      "Plafonnier",
      "light_state",
      [
        [0, 0],
        [1440, 0],
      ],
      { type: "light_onoff", dataType: "boolean" },
    ),
    series(
      "Radiateur",
      "light_state",
      [
        [0, 0],
        [1440, 0],
      ],
      { type: "heater", dataType: "boolean" },
    ),
    series("PIR", "luminosity", [[0, 10]]),
    series("THR", "humidity", [[0, 50]]),
    series("THR", "temperature", [[0, 20]]),
  ];

  it("orders the groups as the spec's table", () => {
    expect(buildRoomLanes(result(mixed), null).map((g) => g.key)).toEqual([
      "temp",
      "hum",
      "lux",
      "presence",
      "heating",
      "lights",
      "shutters",
    ]);
  });

  it("moves the highlighted group to the top of its kind", () => {
    expect(
      buildRoomLanes(result(mixed), "lux")
        .map((g) => g.key)
        .slice(0, 3),
    ).toEqual(["lux", "temp", "hum"]);
    expect(buildRoomLanes(result(mixed), "lights").map((g) => g.key)[3]).toBe("lights");
  });

  it("puts a heater's relay state in Heating and a light's in Lights", () => {
    const keys = buildRoomLanes(result(mixed), null).map((g) => g.key);
    expect(keys).toContain("heating");
    expect(keys).toContain("lights");
  });

  it("draws luminosity on a log scale and humidity with the 40–60 comfort band", () => {
    const groups = buildRoomLanes(result(mixed), null);
    const lux = groups.find((g) => g.key === "lux")!.aggregate;
    const hum = groups.find((g) => g.key === "hum")!.aggregate;
    expect(lux.kind === "line" && lux.log).toBe(true);
    expect(hum.kind === "line" && hum.comfort).toEqual([40, 60]);
  });

  it("gives a single-equipment group no detail lanes", () => {
    const g = buildRoomLanes(result(mixed), null).find((x) => x.key === "presence")!;
    expect(g.detail).toEqual([]);
  });

  it("gives a two-sensor group one aggregate and two detail lanes", () => {
    const two = [
      series(
        "PIR 1",
        "motion",
        [
          [0, 1],
          [10, 0],
          [1440, 0],
        ],
        { dataType: "boolean" },
      ),
      series(
        "PIR 2",
        "motion",
        [
          [0, 0],
          [1440, 0],
        ],
        { dataType: "boolean" },
      ),
    ];
    const g = buildRoomLanes(result(two), null)[0];
    expect(g.key).toBe("presence");
    expect(g.detail).toHaveLength(2);
    expect(g.aggregate.kind).toBe("band");
  });
});

describe("bandIntervals", () => {
  it("turns a boolean series into on intervals and returns its first known time", () => {
    const s = series(
      "PIR",
      "motion",
      [
        [60, 1],
        [70, 0],
        [200, 1],
        [210, 0],
        [1440, 0],
      ],
      { dataType: "boolean" },
    );
    const { segments, firstKnown } = bandIntervals(s);
    expect(firstKnown).toBe(T0 + 60 * MIN);
    expect(segments.filter((g) => g.level === "full").map((g) => [g.from, g.to])).toEqual([
      [T0 + 60 * MIN, T0 + 70 * MIN],
      [T0 + 200 * MIN, T0 + 210 * MIN],
    ]);
  });

  it("reads a pilot-wire enum by mode: comfort full, eco light, off empty", () => {
    const modes = [
      "comfort",
      "comfort_minus_1",
      "comfort_minus_2",
      "eco",
      "frost_protection",
      "off",
    ];
    const s = series(
      "NodOn",
      "pilot_wire_mode",
      [
        [0, 0],
        [60, 3],
        [120, 5],
        [180, 5],
      ],
      {
        type: "heater",
        dataType: "enum",
        enumValues: modes,
      },
    );
    expect(bandIntervals(s).segments.map((g) => [g.state, g.level])).toEqual([
      ["comfort", "full"],
      ["eco", "light"],
      ["off", "empty"],
    ]);
  });

  it("reads a relay heater ON as eco and OFF as comfort (spec 217)", () => {
    const s = series(
      "Relais",
      "light_state",
      [
        [0, 1],
        [60, 0],
        [120, 0],
      ],
      { type: "heater", dataType: "boolean" },
    );
    expect(bandIntervals(s).segments.map((g) => g.state)).toEqual(["eco", "comfort"]);
  });

  it("reads a contact at 0 as open", () => {
    const s = series(
      "Fenêtre",
      "contact_window",
      [
        [0, 0],
        [60, 1],
        [120, 1],
      ],
      { dataType: "boolean" },
    );
    expect(bandIntervals(s).segments.map((g) => [g.state, g.level])).toEqual([
      ["open", "full"],
      ["closed", "empty"],
    ]);
  });
});

describe("aggregateBands", () => {
  it("presence is the union of the sensors' motion (OR), counted at the cursor", () => {
    const a = band(
      series(
        "A",
        "motion",
        [
          [0, 0],
          [10, 1],
          [30, 0],
          [100, 0],
        ],
        { dataType: "boolean" },
      ),
    );
    const b = band(
      series(
        "B",
        "motion",
        [
          [0, 0],
          [20, 1],
          [40, 0],
          [60, 1],
          [70, 0],
          [100, 0],
        ],
        { dataType: "boolean" },
      ),
    );
    const agg = aggregateBands("presence", [a, b]);
    expect(
      agg.segments
        .filter((g) => g.level === "full")
        .map((g) => [(g.from - T0) / MIN, (g.to - T0) / MIN]),
    ).toEqual([
      [10, 40],
      [60, 70],
    ]);
    const at = (m: number) => valueAtCursor(agg, T0 + m * MIN);
    expect(at(5)).toMatchObject({ state: "calm", on: 0, of: 2 });
    expect(at(15)).toMatchObject({ state: "motion", on: 1 });
    expect(at(25)).toMatchObject({ state: "motion", on: 2 });
  });

  it("heating takes the warmest mode and counts the heaters running", () => {
    const modes = [
      "comfort",
      "comfort_minus_1",
      "comfort_minus_2",
      "eco",
      "frost_protection",
      "off",
    ];
    const opts = { type: "heater" as const, dataType: "enum" as const, enumValues: modes };
    const comfort = band(
      series(
        "H1",
        "pilot_wire_mode",
        [
          [0, 0],
          [100, 0],
        ],
        opts,
      ),
    );
    const eco = band(
      series(
        "H2",
        "pilot_wire_mode",
        [
          [0, 3],
          [100, 3],
        ],
        opts,
      ),
    );
    const off = band(
      series(
        "H3",
        "pilot_wire_mode",
        [
          [0, 5],
          [100, 5],
        ],
        opts,
      ),
    );
    const agg = aggregateBands("heating", [eco, off, comfort]);
    expect(valueAtCursor(agg, T0 + 50 * MIN)).toEqual({
      kind: "state",
      state: "comfort",
      on: 1,
      of: 3,
    });
  });

  it("lights are on while any is on, with the number on", () => {
    const opts = { type: "light_onoff" as const, dataType: "boolean" as const };
    const l1 = band(
      series(
        "L1",
        "light_state",
        [
          [0, 1],
          [100, 1],
        ],
        opts,
      ),
    );
    const l2 = band(
      series(
        "L2",
        "light_state",
        [
          [0, 0],
          [50, 1],
          [100, 1],
        ],
        opts,
      ),
    );
    const agg = aggregateBands("lights", [l1, l2]);
    expect(valueAtCursor(agg, T0 + 20 * MIN)).toMatchObject({ state: "on", on: 1 });
    expect(valueAtCursor(agg, T0 + 70 * MIN)).toMatchObject({ state: "on", on: 2 });
  });
});

describe("aggregateCurves", () => {
  const B = 5 * MIN;
  it("averages two thermometers with offset timestamps per bucket", () => {
    const a: Point[] = [
      [T0 + 1 * MIN, 20],
      [T0 + 6 * MIN, 22],
    ];
    const b: Point[] = [[T0 + 3 * MIN, 18]];
    expect(aggregateCurves([a, b], "mean", B)).toEqual([
      [T0 + B / 2, 19],
      [T0 + B + B / 2, 20], // b has no point in the second bucket: it holds 18
    ]);
  });

  it("holds a steady meter's last value in the sum", () => {
    const fridge: Point[] = [[T0, 80]]; // steady, one point
    const desk: Point[] = [
      [T0 + 1 * MIN, 10],
      [T0 + 12 * MIN, 30],
    ];
    expect(aggregateCurves([fridge, desk], "sum", B).map((p) => p[1])).toEqual([90, 110]);
  });

  it("leaves a series out before its first point", () => {
    const a: Point[] = [[T0, 20]];
    const b: Point[] = [[T0 + 7 * MIN, 22]];
    expect(aggregateCurves([a, b], "mean", B).map((p) => p[1])).toEqual([20, 21]);
  });

  it("sums power and takes the max of CO₂", () => {
    const a: Point[] = [[T0, 100]];
    const b: Point[] = [[T0 + MIN, 50]];
    expect(aggregateCurves([a, b], "sum", B)[0][1]).toBe(150);
    expect(aggregateCurves([a, b], "max", B)[0][1]).toBe(100);
  });
});

describe("valueAtCursor", () => {
  it("interpolates a line between two points and is null before the first", () => {
    const lane = {
      kind: "line" as const,
      id: "x",
      name: null,
      points: [
        [0, 10],
        [100, 20],
      ] as Point[],
      unit: null,
      decimals: 1,
    };
    expect(valueAtCursor(lane, 25)).toEqual({ kind: "number", value: 12.5 });
    expect(valueAtCursor(lane, -1)).toBeNull();
  });

  it("counts only the members with a known state", () => {
    const opts = { type: "light_onoff" as const, dataType: "boolean" as const };
    const l1 = band(
      series(
        "L1",
        "light_state",
        [
          [0, 1],
          [100, 1],
        ],
        opts,
      ),
    );
    const l2 = band(
      series(
        "L2",
        "light_state",
        [
          [60, 0],
          [100, 0],
        ],
        opts,
      ),
    ); // recorded from 60
    expect(valueAtCursor(aggregateBands("lights", [l1, l2]), T0 + 20 * MIN)).toMatchObject({
      on: 1,
      of: 1,
    });
  });

  it("reads « no history » on a band before its first state", () => {
    const lane = band(
      series(
        "PIR",
        "motion",
        [
          [600, 1],
          [1440, 1],
        ],
        { dataType: "boolean" },
      ),
    );
    expect(valueAtCursor(lane, T0 + 10 * MIN)).toEqual({ kind: "noHistory" });
  });
});

describe("gapSplit", () => {
  it("splits a line over a gap longer than 3× the median interval", () => {
    const pts: Point[] = [
      [0, 1],
      [10, 1],
      [20, 1],
      [30, 1],
      [200, 1],
      [210, 1],
    ];
    expect(gapSplit(pts).map((s) => s.length)).toEqual([4, 2]);
  });
});
