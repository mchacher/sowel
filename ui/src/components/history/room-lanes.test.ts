import type { TFunction } from "i18next";
import { climateWord } from "./room-format";
import { describe, expect, it } from "vitest";
import {
  aggregateBands,
  windowExtremes,
  curveRange,
  freeLabelSpot,
  drawnPoints,
  groupReading,
  niceTicks,
  timeAtX,
  sharedValues,
  highlightFirst,
  aggregateCurves,
  bandIntervals,
  buildRoomLanes,
  climateTone,
  gapSplit,
  liveValueOf,
  shutterEnd,
  splitEmptyGroups,
  valueAtCursor,
  type BandLane,
  type CurveLane,
  type Point,
} from "./room-lanes";
import type {
  ZoneAggregatedData,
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
  opts: { type?: EquipmentType; dataType?: DataType; enumValues?: string[]; zoneId?: string } = {},
): ZoneHistorySeries {
  return {
    equipmentId: `eq-${name}`,
    equipmentName: name,
    equipmentType: opts.type ?? "sensor",
    zoneId: opts.zoneId ?? "z",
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
      "on_off_state",
      [
        [0, 0],
        [1440, 0],
      ],
      { type: "light_onoff", dataType: "boolean" },
    ),
    series(
      "Radiateur",
      "on_off_state",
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
      "climate",
      "lights",
      "shutters",
    ]);
  });

  it("moves the highlighted group to the top, a band too", () => {
    expect(
      buildRoomLanes(result(mixed), "lux")
        .map((g) => g.key)
        .slice(0, 3),
    ).toEqual(["lux", "temp", "hum"]);
    expect(buildRoomLanes(result(mixed), "lights").map((g) => g.key)[0]).toBe("lights");
  });

  it("puts a heater's relay state in Heating and a light's in Lights", () => {
    const keys = buildRoomLanes(result(mixed), null).map((g) => g.key);
    expect(keys).toContain("climate");
    expect(keys).toContain("lights");
  });

  it("draws luminosity on a log scale", () => {
    const groups = buildRoomLanes(result(mixed), null);
    const lux = groups.find((g) => g.key === "lux")!.aggregate;
    expect(lux.kind === "line" && lux.log).toBe(true);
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
      "on_off_state",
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
    const agg = aggregateBands("climate", [eco, off, comfort]);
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
        "on_off_state",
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
        "on_off_state",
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
        "on_off_state",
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
        "on_off_state",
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

// ============================================================
// Spec 232 — the page
// ============================================================

describe("luminosity lane (spec 232)", () => {
  it("is stepped: between two points it holds the earlier value", () => {
    const [g] = buildRoomLanes(
      result([
        series("PIR", "luminosity", [
          [0, 100],
          [60, 2000],
        ]),
      ]),
      null,
    );
    expect(g.key).toBe("lux");
    expect(g.aggregate.kind === "line" && g.aggregate.stepped).toBe(true);
    expect(valueAtCursor(g.aggregate, T0 + 30 * MIN)).toEqual({ kind: "number", value: 100 });
  });

  it("leaves temperature interpolated", () => {
    const [g] = buildRoomLanes(
      result([
        series("T", "temperature", [
          [0, 18],
          [60, 20],
        ]),
      ]),
      null,
    );
    expect(g.aggregate.kind === "line" && g.aggregate.stepped).toBeFalsy();
    expect(valueAtCursor(g.aggregate, T0 + 30 * MIN)).toEqual({ kind: "number", value: 19 });
  });
});

describe("splitEmptyGroups", () => {
  const groups = buildRoomLanes(
    result([
      series("T", "temperature", [[0, 19]]),
      series("PIR", "motion", [], { dataType: "boolean" }),
      series("Lamp", "on_off_state", [[100, 1]], { type: "light_onoff", dataType: "boolean" }),
    ]),
    "lights",
  );

  it("names a group whose series have no point and does not draw it", () => {
    const { shown, empty } = splitEmptyGroups(groups);
    expect(empty).toEqual(["presence"]);
    expect(shown.map((g) => g.key)).not.toContain("presence");
  });

  it("draws a band with a single known point", () => {
    expect(splitEmptyGroups(groups).shown.map((g) => g.key)).toContain("lights");
  });

  it("keeps the order buildRoomLanes gave", () => {
    const order = groups.map((g) => g.key).filter((k) => k !== "presence");
    expect(splitEmptyGroups(groups).shown.map((g) => g.key)).toEqual(order);
  });
});

describe("liveValueOf", () => {
  const agg = {
    temperature: 20.8,
    humidity: null,
    luminosity: 2100,
    motion: false,
    motionSensors: 1,
    lightsOn: 1,
    lightsTotal: 2,
    shuttersTotal: 2,
    averageShutterPosition: 48,
    powerTotal: null,
  } as unknown as ZoneAggregatedData;

  it("gives the zone's temperature", () => {
    expect(liveValueOf("temp", agg)).toEqual({ kind: "number", value: 20.8 });
  });
  it("gives lights as « 1 of 2 on »", () => {
    expect(liveValueOf("lights", agg)).toEqual({ kind: "state", state: "on", on: 1, of: 2 });
  });
  it("gives presence as calm when no motion", () => {
    expect(liveValueOf("presence", agg)).toEqual({ kind: "state", state: "calm", on: 0, of: 1 });
  });
  it("gives the shutters' mean position", () => {
    expect(liveValueOf("shutters", agg)).toEqual({ kind: "number", value: 48 });
  });
  it("is null where the zone has no value", () => {
    expect(liveValueOf("hum", agg)).toBeNull();
    expect(liveValueOf("power", agg)).toBeNull();
  });
  it("is null for a group with no live aggregate", () => {
    expect(liveValueOf("climate", agg)).toBeNull();
  });
});

describe("shutterEnd", () => {
  it("reads the ends as words once rounded, as the pill does", () => {
    expect(shutterEnd(0.4)).toBe("closed");
    expect(shutterEnd(99.6)).toBe("open");
    expect(shutterEnd(1.5)).toBeNull();
    expect(shutterEnd(48)).toBeNull();
  });
});

describe("band read at the data end (spec 232)", () => {
  it("reads the last state with the cursor parked on the window end", () => {
    const groups = buildRoomLanes(
      result([
        series(
          "Door",
          "contact_door",
          [
            [0, 1],
            [600, 0],
            [1440, 0],
          ],
          { dataType: "boolean" },
        ),
        series(
          "Window",
          "contact_window",
          [
            [0, 1],
            [1440, 1],
          ],
          { dataType: "boolean" },
        ),
      ]),
      null,
    );
    const g = groups.find((x) => x.key === "openings")!;
    expect(valueAtCursor(g.aggregate, T0 + 1440 * MIN)).toEqual({
      kind: "state",
      state: "open",
      on: 1,
      of: 2,
    });
  });
});

describe("curve range (#1385)", () => {
  it("scales a dry room on its data", () => {
    const range = curveRange([32, 35]);
    expect(range[0]).toBeCloseTo(31.64);
    expect(range[1]).toBeCloseTo(35.36);
  });

  it("pads a flat series by one unit", () => {
    expect(curveRange([45, 45])).toEqual([44, 46]);
  });
});

describe("window lowest and highest points", () => {
  const pts: [number, number][] = [
    [0, 21],
    [10, 19.5],
    [20, 22.4],
    [30, 20],
    [40, 23],
  ];

  it("finds the lowest and highest points with their time", () => {
    expect(windowExtremes(pts, 0, 30)).toEqual({ min: [10, 19.5], max: [20, 22.4] });
  });

  it("keeps to the window: a point past the data end is left out", () => {
    expect(windowExtremes(pts, 15, 35)).toEqual({ min: [30, 20], max: [20, 22.4] });
  });

  it("keeps the first point when a value repeats", () => {
    expect(
      windowExtremes(
        [
          [0, 20],
          [5, 19],
          [9, 19],
          [12, 21],
        ],
        0,
        20,
      )?.min,
    ).toEqual([5, 19]);
  });

  it("counts the level a stepped curve holds into the window", () => {
    // 0 lx written before the window, then 300 and 50 inside it.
    const lux: [number, number][] = [
      [-10, 0],
      [5, 300],
      [20, 50],
    ];
    expect(windowExtremes(lux, 0, 30, true)).toEqual({ min: [0, 0], max: [5, 300] });
    expect(windowExtremes(lux, 0, 30)).toEqual({ min: [20, 50], max: [5, 300] });
    // One write inside the window still changes the drawn curve.
    expect(windowExtremes(lux.slice(0, 2), 0, 30, true)).toEqual({ min: [0, 0], max: [5, 300] });
  });

  it("gives nothing for a flat curve or a single point", () => {
    expect(
      windowExtremes(
        [
          [0, 20],
          [5, 20],
        ],
        0,
        10,
      ),
    ).toBeNull();
    expect(windowExtremes([[0, 20]], 0, 10)).toBeNull();
    expect(windowExtremes(pts, 100, 200)).toBeNull();
  });
});

describe("buildRoomLanes with sub-zone detail (spec 235)", () => {
  const byZone = (s: ZoneHistorySeries) =>
    s.zoneId === "z"
      ? { id: `eq:${s.equipmentId}`, name: s.equipmentName }
      : { id: `zone:${s.zoneId}`, name: s.zoneId.toUpperCase(), zoneId: s.zoneId };
  const pir = (name: string, zoneId: string, on: number) =>
    series(
      name,
      "motion",
      [
        [0, 0],
        [on, 1],
        [on + 10, 0],
      ],
      { dataType: "boolean", zoneId },
    );

  it("draws one presence line per sub-zone, the aggregate on when any is on", () => {
    const res = result([
      pir("PIR a", "rdc", 60),
      pir("PIR b", "rdc", 120),
      pir("PIR c", "etage", 180),
    ]);
    const [presence] = buildRoomLanes(res, null, byZone);
    expect(presence.detail.map((d) => [d.name, d.zoneId])).toEqual([
      ["RDC", "rdc"],
      ["ETAGE", "etage"],
    ]);
    const rdc = presence.detail[0] as BandLane;
    const agg = presence.aggregate as BandLane;
    const at = (lane: BandLane, m: number) => valueAtCursor(lane, T0 + m * MIN);
    expect(at(rdc, 65)).toMatchObject({ state: "motion", on: 1, of: 2 });
    expect(at(agg, 65)).toMatchObject({ state: "motion", on: 1, of: 3 });
  });

  it("averages the thermometers of one sub-zone into its line", () => {
    const res = result([
      series(
        "T1",
        "temperature",
        [
          [0, 18],
          [60, 18],
        ],
        { zoneId: "rdc" },
      ),
      series(
        "T2",
        "temperature",
        [
          [0, 22],
          [60, 22],
        ],
        { zoneId: "rdc" },
      ),
      series(
        "T3",
        "temperature",
        [
          [0, 15],
          [60, 15],
        ],
        { zoneId: "etage" },
      ),
    ]);
    const [temp] = buildRoomLanes(res, null, byZone);
    const rdc = temp.detail.find((d) => d.name === "RDC")!;
    expect(rdc.kind).toBe("line");
    expect((rdc as { points: Point[] }).points.every(([, v]) => v === 20)).toBe(true);
  });

  it("lists the lines in tree order, not in the series' order", () => {
    const ordered = (s: ZoneHistorySeries) => ({
      ...byZone(s),
      order: s.zoneId === "rdc" ? 0 : 1,
    });
    const res = result([pir("PIR c", "etage", 180), pir("PIR a", "rdc", 60)]);
    const [presence] = buildRoomLanes(res, null, ordered);
    expect(presence.detail.map((d) => d.name)).toEqual(["RDC", "ETAGE"]);
  });

  it("counts the series, not the lines, and overlays the zone's own setpoints only", () => {
    const res = result([
      series(
        "T1",
        "temperature",
        [
          [0, 18],
          [60, 18],
        ],
        { zoneId: "rdc" },
      ),
      series(
        "T2",
        "temperature",
        [
          [0, 22],
          [60, 22],
        ],
        { zoneId: "rdc" },
      ),
      series(
        "T3",
        "temperature",
        [
          [0, 15],
          [60, 15],
        ],
        { zoneId: "etage" },
      ),
      series("Th salon", "setpoint", [[0, 21]], { zoneId: "rdc" }),
    ]);
    const [temp] = buildRoomLanes(res, null, byZone);
    expect(temp.count).toBe(3);
    expect(temp.aggregate.kind === "line" && temp.aggregate.overlay).toBeFalsy();
  });

  it("keeps one line per series without detailOf", () => {
    const res = result([pir("PIR a", "rdc", 60), pir("PIR b", "rdc", 120)]);
    const [presence] = buildRoomLanes(res, null);
    expect(presence.detail.map((d) => d.name)).toEqual(["PIR a", "PIR b"]);
  });

  it("shows no detail when everything sits in one sub-zone", () => {
    const res = result([pir("PIR a", "rdc", 60), pir("PIR b", "rdc", 120)]);
    const [presence] = buildRoomLanes(res, null, byZone);
    expect(presence.detail).toEqual([]);
  });
});

describe("highlightFirst (spec 232, phone layout)", () => {
  const groups = buildRoomLanes(
    result([
      series("t", "temperature", [
        [0, 20],
        [10, 21],
      ]),
      series("h", "humidity", [
        [0, 40],
        [10, 41],
      ]),
      series("m", "motion", [
        [0, 0],
        [10, 1],
      ]),
    ]),
    null,
  );
  it("puts the tapped group first, even a band before the curves", () => {
    expect(highlightFirst(groups, "presence").map((g) => g.key)).toEqual([
      "presence",
      "temp",
      "hum",
    ]);
  });
  it("keeps the order without a tapped group, or with one the room lacks", () => {
    const order = ["temp", "hum", "presence"];
    expect(highlightFirst(groups, null).map((g) => g.key)).toEqual(order);
    expect(highlightFirst(groups, "co2").map((g) => g.key)).toEqual(order);
  });
});

describe("groupReading (spec 232, phone layout)", () => {
  const [temp] = buildRoomLanes(
    result([
      series("t", "temperature", [
        [0, 20],
        [10, 22],
      ]),
    ]),
    null,
  );
  const agg = { temperature: 25 } as ZoneAggregatedData;
  it("reads the live value, the pill's, while the cursor is on now", () => {
    expect(groupReading(temp, T0 + 5 * MIN, true, agg)).toEqual({ kind: "number", value: 25 });
  });
  it("reads the history once the cursor has moved", () => {
    expect(groupReading(temp, T0 + 5 * MIN, false, agg)).toEqual({ kind: "number", value: 21 });
  });
  it("falls back to the history when the zone has no live value", () => {
    const none = { temperature: null } as ZoneAggregatedData;
    expect(groupReading(temp, T0 + 5 * MIN, true, none)).toEqual({ kind: "number", value: 21 });
    expect(groupReading(temp, T0 + 5 * MIN, true, undefined)).toEqual({
      kind: "number",
      value: 21,
    });
  });
});

describe("freeLabelSpot (spec 232, phone layout)", () => {
  const box = { left: 0, right: 300, top: 0, bottom: 80 };
  const flat: Point[] = [[0, 40]];
  it("names the line under it at the right end when the curve runs above", () => {
    const spot = freeLabelSpot(
      [
        [0, 20],
        [300, 20],
      ],
      flat,
      box,
      60,
    );
    expect(spot).toEqual({ right: 300, baseline: 52 });
  });
  it("goes above the line when the curve runs just under it", () => {
    const spot = freeLabelSpot(
      [
        [0, 48],
        [300, 48],
      ],
      flat,
      box,
      60,
    );
    expect(spot).toEqual({ right: 300, baseline: 36 });
  });
  it("slides left past a stretch the curve crosses on both sides", () => {
    // A curve zigzagging across the line over the last 100 px, above it before.
    const curve: Point[] = [
      [0, 10],
      [200, 10],
      [220, 60],
      [240, 20],
      [260, 60],
      [280, 20],
      [300, 60],
    ];
    const spot = freeLabelSpot(curve, flat, box, 60);
    expect(spot).not.toBeNull();
    expect(spot!.right).toBeLessThan(220);
  });
  it("sees a curve that crosses the label between two far points", () => {
    expect(
      freeLabelSpot(
        [
          [0, 10],
          [300, 50],
        ],
        flat,
        { ...box, left: 240 },
        60,
      ),
    ).toEqual({
      right: 300,
      baseline: 36,
    });
  });
  it("draws nothing when no place is free", () => {
    const curve: Point[] = Array.from({ length: 61 }, (_, i) => [i * 5, i % 2 ? 0 : 80]);
    expect(freeLabelSpot(curve, flat, box, 60)).toBeNull();
  });
  it("does not straddle a change of the setpoint", () => {
    const spot = freeLabelSpot(
      [
        [0, 5],
        [300, 5],
      ],
      [
        [0, 60],
        [280, 40],
      ],
      box,
      60,
    );
    expect(spot!.right).toBeLessThanOrEqual(280);
  });
  it("draws nothing when the stretch is shorter than the label", () => {
    expect(
      freeLabelSpot(
        [
          [0, 5],
          [300, 5],
        ],
        flat,
        { ...box, left: 260 },
        60,
      ),
    ).toBeNull();
  });
});

describe("sharedValues (spec 232, detail on one scale)", () => {
  it("gathers every lane's values up to the data end, bands left out", () => {
    const [temp, presence] = buildRoomLanes(
      result([
        series("a", "temperature", [
          [0, 19],
          [10, 20],
        ]),
        series("b", "temperature", [
          [0, 23],
          [10, 24],
          [60, 99],
        ]),
        series("m", "motion", [
          [0, 0],
          [10, 1],
        ]),
        series("n", "motion", [
          [0, 0],
          [10, 1],
        ]),
      ]),
      null,
    );
    expect(sharedValues(temp.detail, T0, T0 + 30 * MIN).sort()).toEqual([19, 20, 23, 24]);
    expect(sharedValues(presence.detail, T0, T0 + 30 * MIN)).toEqual([]);
  });

  it("counts what each lane draws before the window, so all share one range", () => {
    const line = (id: string, points: Point[], stepped = false): CurveLane => ({
      kind: "line",
      id,
      name: id,
      points,
      unit: null,
      decimals: 0,
      stepped,
    });
    // An hourly mean sits mid-hour: the first one can fall before the window.
    const a = line("a", [
      [T0 - 30 * MIN, 12],
      [T0 + 30 * MIN, 19],
    ]);
    const b = line("b", [[T0 + 30 * MIN, 23]]);
    expect(sharedValues([a, b], T0, T0 + 60 * MIN)).toEqual([12, 19, 23]);
    // A stepped lane is drawn from the window start at the value it held.
    const held = line(
      "c",
      [
        [T0 - 300 * MIN, 400],
        [T0 + 10 * MIN, 5],
      ],
      true,
    );
    expect(drawnPoints(held, T0, T0 + 60 * MIN)).toEqual([
      [T0, 400],
      [T0 + 10 * MIN, 5],
      [T0 + 60 * MIN, 5],
    ]);
    expect(sharedValues([held], T0, T0 + 60 * MIN)).toEqual([400, 5, 5]);
  });
});

describe("timeAtX (spec 232)", () => {
  const to = T0 + 1000;
  it("keeps the cursor inside the window, whatever the pointer does", () => {
    expect(timeAtX(50, 100, T0, to, to)).toBe(T0 + 500);
    // A finger dragged past the left edge.
    expect(timeAtX(-28, 100, T0, to, to)).toBe(T0);
    expect(timeAtX(140, 100, T0, to, to)).toBe(to);
    // The data can stop before the window does.
    expect(timeAtX(90, 100, T0, to, T0 + 600)).toBe(T0 + 600);
  });
});

describe("niceTicks (spec 232)", () => {
  it("gives two or three round values", () => {
    expect(niceTicks(18.2, 23.6, 0.1)).toEqual([20, 22]);
  });

  it("never goes under what the labels tell apart", () => {
    // 45, 45.5 and 46 % would read 45, 46 and 46.
    expect(niceTicks(44.9, 46.1, 1)).toEqual([45, 46]);
    expect(niceTicks(5, 5, 1)).toEqual([]);
  });
});

describe("the climate group and thermostats (#1381)", () => {
  const MODES = ["auto", "heat", "cool", "dry", "fan", "off"];
  const state = (name: string, pts: [number, number][], zoneId?: string) =>
    series(name, "on_off_state", pts, { type: "thermostat", dataType: "boolean", zoneId });
  const mode = (name: string, pts: [number, number][], enumValues: string[] | undefined = MODES) =>
    series(name, "operation_mode", pts, { type: "thermostat", dataType: "enum", enumValues });
  const climate = (s: ZoneHistorySeries[]) =>
    buildRoomLanes(result(s), null).find((g) => g.key === "climate");
  const words = (lane: unknown) =>
    (lane as BandLane).segments.map((g) => [
      (g.from - T0) / MIN,
      (g.to - T0) / MIN,
      g.state,
      g.level,
    ]);

  it("draws one band from the run state and the mode", () => {
    const g = climate([
      state("AC", [
        [0, 0],
        [60, 1],
        [180, 0],
        [240, 0],
      ]),
      mode("AC", [
        [0, 1],
        [120, 2],
        [240, 2],
      ]),
    ])!;
    expect(g.count).toBe(1);
    expect(g.detail).toEqual([]);
    expect(words(g.aggregate)).toEqual([
      [0, 60, "off", "empty"],
      [60, 120, "heat", "full"],
      [120, 180, "cool", "full"],
      [180, 240, "off", "empty"],
    ]);
  });

  it("says running, not a mode, while the mode is not recorded yet", () => {
    const g = climate([
      state("AC", [
        [0, 1],
        [100, 1],
      ]),
      mode("AC", [
        [40, 2],
        [100, 2],
      ]),
    ])!;
    expect(words(g.aggregate)).toEqual([
      [0, 40, "on", "full"],
      [40, 100, "cool", "full"],
    ]);
  });

  it("a thermostat without a mode is a stove: it heats", () => {
    const g = climate([
      state("Stove", [
        [0, 1],
        [100, 1],
      ]),
    ])!;
    expect(words(g.aggregate)).toEqual([[0, 100, "heat", "full"]]);
  });

  it("a mode without a run state runs unless it is off", () => {
    const g = climate([
      mode("Valve", [
        [0, 1],
        [50, 5],
        [100, 5],
      ]),
    ])!;
    expect(words(g.aggregate)).toEqual([
      [0, 50, "heat", "full"],
      [50, 100, "off", "empty"],
    ]);
  });

  it("reads the mode in the values the series was encoded with", () => {
    const g = climate([
      state("AC", [
        [0, 1],
        [100, 1],
      ]),
      mode(
        "AC",
        [
          [0, 1],
          [100, 1],
        ],
        ["HEAT_PUMP", "cool", "x"],
      ),
    ])!;
    expect(words(g.aggregate)).toEqual([[0, 100, "cool", "full"]]);
  });

  it("counts a running thermostat with the heaters", () => {
    const heater = (name: string, v: number) =>
      series(
        name,
        "pilot_wire_mode",
        [
          [0, v],
          [100, v],
        ],
        { type: "heater", dataType: "enum" },
      );
    const g = climate([
      heater("H1", 3),
      state("AC", [
        [0, 1],
        [100, 1],
      ]),
      mode("AC", [
        [0, 2],
        [100, 2],
      ]),
    ])!;
    expect(g.detail).toHaveLength(2);
    expect(valueAtCursor(g.aggregate, T0 + 50 * MIN)).toEqual({
      kind: "state",
      state: "cool",
      on: 1,
      of: 2,
    });
  });

  it("keeps a maker's own mode in its own word, and ahead of a heater that is off", () => {
    const g = climate([
      series(
        "H1",
        "pilot_wire_mode",
        [
          [0, 5],
          [100, 5],
        ],
        { type: "heater", dataType: "enum" },
      ),
      mode(
        "AC",
        [
          [0, 2],
          [100, 2],
        ],
        ["off", "heat", "heat_cool"],
      ),
    ])!;
    expect(words(g.aggregate)).toEqual([[0, 100, "heat_cool", "full"]]);
    const t = ((k: string) => k) as unknown as TFunction;
    expect(["heat_cool", "heat", "eco", "on"].map((w) => climateWord(t, w))).toEqual([
      "heat_cool",
      "thermostat.modes.heat",
      "controls.heater.eco",
      "roomHistory.state.running",
    ]);
  });

  it("never paints anything but heating as warm", () => {
    expect(["comfort", "comfort_minus_1", "heat"].map(climateTone)).toEqual([
      "warm",
      "warm",
      "warm",
    ]);
    expect(climateTone("cool")).toBe("cool");
    expect(["eco", "auto", "dry", "fan", "on"].map(climateTone)).toEqual(Array(5).fill("neutral"));
  });
});
