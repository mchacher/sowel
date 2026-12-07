import { describe, expect, it } from "vitest";
import {
  queryZoneHistory,
  resolveZoneHistoryWindow,
  selectZoneHistoryBindings,
} from "./zone-history.js";
import { createLogger } from "../core/logger.js";
import type { InfluxClient } from "../core/influx-client.js";
import type {
  DataBindingWithValue,
  DataCategory,
  DataType,
  EquipmentType,
  EquipmentWithDetails,
} from "../shared/types.js";

const logger = createLogger("silent").logger;
const ZONE = "zone-1";
const H = 3_600_000;

function binding(
  alias: string,
  category: DataCategory,
  type: DataType = "number",
  extra: Partial<DataBindingWithValue> = {},
): DataBindingWithValue {
  return {
    id: `b-${alias}-${Math.random()}`,
    equipmentId: "",
    deviceDataId: "dd",
    alias,
    deviceId: "dev",
    deviceName: "Device",
    key: alias,
    type,
    category,
    value: null,
    lastUpdated: null,
    lastChanged: null,
    stale: false,
    ...extra,
  } as DataBindingWithValue;
}

function equipment(
  name: string,
  type: EquipmentType,
  dataBindings: DataBindingWithValue[],
  extra: Partial<EquipmentWithDetails> = {},
): EquipmentWithDetails {
  return {
    id: `eq-${name}`,
    name,
    zoneId: ZONE,
    type,
    enabled: true,
    createdAt: "",
    updatedAt: "",
    dataBindings,
    orderBindings: [],
    status: "online",
    ...extra,
  } as EquipmentWithDetails;
}

const room = (): EquipmentWithDetails[] => [
  equipment("THR", "sensor", [
    binding("temperature", "temperature"),
    binding("humidity", "humidity"),
    binding("battery", "battery"),
  ]),
  equipment("PIR", "sensor", [binding("occupancy", "motion", "boolean")]),
  equipment("Radiateur", "heater", [binding("state", "light_state", "boolean")]),
  equipment("Plafonnier", "light_onoff", [binding("state", "light_state", "boolean")]),
  equipment("Volet", "shutter", [binding("shutter_position", "shutter_position")]),
  equipment("Inter", "button", [binding("action", "action", "enum")]),
];

const names = (sel: ReturnType<typeof selectZoneHistoryBindings>) =>
  sel.map((s) => `${s.equipment.name}.${s.binding.alias}`);

describe("selectZoneHistoryBindings", () => {
  it("keeps the room's series and leaves out battery and button action", () => {
    expect(names(selectZoneHistoryBindings(room(), ZONE))).toEqual([
      "THR.temperature",
      "THR.humidity",
      "PIR.occupancy",
      "Radiateur.state",
      "Plafonnier.state",
      "Volet.shutter_position",
    ]);
  });

  it("leaves out light_state on a switch", () => {
    const eqs = [equipment("Prise", "switch", [binding("state", "light_state", "boolean")])];
    expect(selectZoneHistoryBindings(eqs, ZONE)).toEqual([]);
  });

  it("keeps a pilot-wire heater's mode and leaves out its on/off state", () => {
    const eqs = [
      equipment("NodOn", "heater", [
        binding("state", "light_state", "boolean"),
        binding("pilot_wire_mode", "pilot_wire_mode", "enum"),
      ]),
    ];
    expect(names(selectZoneHistoryBindings(eqs, ZONE))).toEqual(["NodOn.pilot_wire_mode"]);
  });

  it("reads a heater with only a pilot-wire order as pilot-wire and leaves out its state", () => {
    const eqs = [
      equipment("NodOn", "heater", [binding("state", "light_state", "boolean")], {
        orderBindings: [{ alias: "pilot_wire_mode", category: "set_pilot_wire_mode" }] as never,
      }),
    ];
    expect(selectZoneHistoryBindings(eqs, ZONE)).toEqual([]);
  });

  it("leaves out a binding forced off", () => {
    const eqs = [
      equipment("PIR", "sensor", [binding("occupancy", "motion", "boolean", { historize: 0 })]),
    ];
    expect(selectZoneHistoryBindings(eqs, ZONE)).toEqual([]);
  });

  it("leaves out disabled equipments and those of another zone", () => {
    const eqs = [
      equipment("Off", "sensor", [binding("temperature", "temperature")], { enabled: false }),
      equipment("Child", "sensor", [binding("temperature", "temperature")], { zoneId: "child" }),
    ];
    expect(selectZoneHistoryBindings(eqs, ZONE)).toEqual([]);
  });
});

describe("resolveZoneHistoryWindow", () => {
  const now = Date.parse("2026-12-07T15:00:00Z");

  it("defaults to the last 24 h ending now", () => {
    const w = resolveZoneHistoryWindow(undefined, undefined, now);
    expect(w).toEqual({ from: new Date(now - 24 * H), to: new Date(now) });
  });

  it("accepts a relative -7d", () => {
    const w = resolveZoneHistoryWindow("-7d", undefined, now);
    expect("from" in w && w.from.getTime()).toBe(now - 7 * 24 * H);
  });

  it.each([
    ["8 days", new Date(now - 8 * 24 * H).toISOString(), undefined],
    [
      "before retention",
      new Date(now - 9 * 24 * H).toISOString(),
      new Date(now - 8 * 24 * H).toISOString(),
    ],
    ["to before from", new Date(now - H).toISOString(), new Date(now - 2 * H).toISOString()],
    ["garbage", "yesterday", undefined],
  ])("refuses %s", (_label, from, to) => {
    expect(resolveZoneHistoryWindow(from, to, now)).toHaveProperty("error");
  });
});

/** Fake InfluxClient recording every Flux run; `boom` makes queries for that alias throw. */
function makeInflux(capture: string[], boom?: string): InfluxClient {
  const queryApi = {
    iterateRows(flux: string) {
      capture.push(flux);
      if (boom && flux.includes(`r.alias == "${boom}"`)) throw new Error("influx boom");
      const isLast = flux.includes("|> last()");
      return {
        async *[Symbol.asyncIterator]() {
          if (isLast) return;
          yield {
            values: { _time: "2026-12-07T10:00:00Z", _value: 1, mean: 20 },
            tableMeta: { toObject: (v: unknown) => v },
          };
        },
      };
    },
  };
  return {
    getConfig: () => ({ org: "o", bucket: "sowel" }),
    getClient: () => ({ getQueryApi: () => queryApi }),
  } as unknown as InfluxClient;
}

describe("queryZoneHistory", () => {
  const nights = () => [{ start: "a", end: "b" }];

  it("reads every series raw over 24 h", async () => {
    const capture: string[] = [];
    const to = new Date("2026-12-07T15:00:00Z");
    const res = await queryZoneHistory(
      { influxClient: makeInflux(capture), equipments: room(), getNights: nights },
      ZONE,
      { from: new Date(to.getTime() - 24 * H), to },
      logger,
    );
    expect(res.resolution).toBe("raw");
    expect(res.series).toHaveLength(6);
    expect(capture.some((q) => q.includes("aggregateWindow"))).toBe(false);
    expect(res.nights).toEqual(nights());
  });

  it("over 7 days, averages continuous series hourly but keeps states and shutters raw", async () => {
    const capture: string[] = [];
    const to = new Date("2026-12-07T15:00:00Z");
    const res = await queryZoneHistory(
      { influxClient: makeInflux(capture), equipments: room(), getNights: nights },
      ZONE,
      { from: new Date(to.getTime() - 7 * 24 * H), to },
      logger,
    );
    expect(res.resolution).toBe("1h");
    const aggregated = (alias: string) =>
      capture.some((q) => q.includes(`r.alias == "${alias}"`) && q.includes("aggregateWindow"));
    expect(aggregated("temperature")).toBe(true);
    expect(aggregated("occupancy")).toBe(false);
    expect(aggregated("shutter_position")).toBe(false);
    // the shutter gets the carry-in query of a stepped series
    expect(
      capture.some((q) => q.includes(`r.alias == "shutter_position"`) && q.includes("|> last()")),
    ).toBe(true);
  });

  it("returns a failing series empty and the others intact", async () => {
    const to = new Date("2026-12-07T15:00:00Z");
    const res = await queryZoneHistory(
      { influxClient: makeInflux([], "humidity"), equipments: room(), getNights: nights },
      ZONE,
      { from: new Date(to.getTime() - 24 * H), to },
      logger,
    );
    expect(res.series.find((s) => s.alias === "humidity")!.points).toEqual([]);
    expect(res.series.find((s) => s.alias === "temperature")!.points.length).toBeGreaterThan(0);
  });

  it("names the offline equipments that have a series", async () => {
    const eqs = room();
    eqs[1].status = "offline"; // PIR
    eqs[5].status = "offline"; // button: no category of the sheet, not named
    // an offline light whose state is not historized is still named
    eqs.push(
      equipment(
        "Spot",
        "light_onoff",
        [binding("state", "light_state", "boolean", { historize: 0 })],
        {
          status: "offline",
        },
      ),
    );
    const to = new Date("2026-12-07T15:00:00Z");
    const res = await queryZoneHistory(
      { influxClient: makeInflux([]), equipments: eqs, getNights: nights },
      ZONE,
      { from: new Date(to.getTime() - 24 * H), to },
      logger,
    );
    expect(res.offline).toEqual(["PIR", "Spot"]);
  });
});
