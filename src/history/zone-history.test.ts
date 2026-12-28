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
import { OPERATION_MODE_VALUES } from "../shared/thermostat-contract.js";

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
  equipment("Radiateur", "heater", [binding("state", "on_off_state", "boolean")]),
  equipment("Plafonnier", "light_onoff", [binding("state", "on_off_state", "boolean")]),
  equipment("Volet", "shutter", [binding("shutter_position", "shutter_position")]),
  equipment("Inter", "button", [binding("action", "action", "enum")]),
];

const names = (sel: ReturnType<typeof selectZoneHistoryBindings>) =>
  sel.map((s) => `${s.equipment.name}.${s.binding.alias}`);

describe("selectZoneHistoryBindings", () => {
  it("keeps the room's series and leaves out battery and button action", () => {
    expect(names(selectZoneHistoryBindings(room(), new Set([ZONE])))).toEqual([
      "THR.temperature",
      "THR.humidity",
      "PIR.occupancy",
      "Radiateur.state",
      "Plafonnier.state",
      "Volet.shutter_position",
    ]);
  });

  it("leaves out on_off_state on a switch", () => {
    const eqs = [equipment("Prise", "switch", [binding("state", "on_off_state", "boolean")])];
    expect(selectZoneHistoryBindings(eqs, new Set([ZONE]))).toEqual([]);
  });

  it("leaves out the on/off of a light's plug in measures only (spec 266)", () => {
    const eqs = [
      equipment("Lampe", "light_onoff", [
        binding("state_2", "on_off_state", "boolean"),
        binding("state", "on_off_state", "boolean", { ofMeter: true }),
      ]),
    ];
    expect(names(selectZoneHistoryBindings(eqs, new Set([ZONE])))).toEqual(["Lampe.state_2"]);
  });

  it("keeps a pilot-wire heater's mode and leaves out its on/off state", () => {
    const eqs = [
      equipment("NodOn", "heater", [
        binding("state", "on_off_state", "boolean"),
        binding("pilot_wire_mode", "pilot_wire_mode", "enum"),
      ]),
    ];
    expect(names(selectZoneHistoryBindings(eqs, new Set([ZONE])))).toEqual([
      "NodOn.pilot_wire_mode",
    ]);
  });

  it("reads a heater with only a pilot-wire order as pilot-wire and leaves out its state", () => {
    const eqs = [
      equipment("NodOn", "heater", [binding("state", "on_off_state", "boolean")], {
        orderBindings: [{ alias: "pilot_wire_mode", category: "set_pilot_wire_mode" }] as never,
      }),
    ];
    expect(selectZoneHistoryBindings(eqs, new Set([ZONE]))).toEqual([]);
  });

  // #1381
  const ac = (...extra: DataBindingWithValue[]) =>
    equipment("AC", "thermostat", [
      binding("temperature", "temperature"),
      binding("setpoint", "setpoint"),
      ...extra,
    ]);

  it("keeps a thermostat's run state and its mode, published with a category or not", () => {
    for (const category of ["operation_mode", "generic"] as const) {
      const eqs = [
        ac(
          binding("state", "on_off_state", "boolean"),
          binding("operationMode", category, "enum"),
          binding("fanSpeed", "generic", "enum"),
        ),
      ];
      expect(names(selectZoneHistoryBindings(eqs, new Set([ZONE])))).toEqual([
        "AC.temperature",
        "AC.setpoint",
        "AC.state",
        "AC.operationMode",
      ]);
    }
  });

  it("reads one run state per thermostat, never its plug's", () => {
    const eqs = [
      ac(
        binding("power", "on_off_state", "boolean"),
        binding("state_2", "on_off_state", "boolean", { ofMeter: true }),
      ),
      ac(binding("power", "on_off_state", "boolean"), binding("state", "on_off_state", "boolean")),
    ];
    expect(
      names(selectZoneHistoryBindings(eqs, new Set([ZONE]))).filter((n) => /power|state/.test(n)),
    ).toEqual(["AC.power", "AC.state"]);
  });

  it("the mode follows the run state: with it even when not recorded, never without it", () => {
    const mode = binding("operationMode", "operation_mode", "enum", { historize: 0 });
    const read = (historize: number | null) =>
      names(
        selectZoneHistoryBindings(
          [ac(binding("state", "on_off_state", "boolean", { historize }), mode)],
          new Set([ZONE]),
        ),
      );
    expect(read(null)).toContain("AC.operationMode");
    expect(read(0)).not.toContain("AC.operationMode");
  });

  it("leaves out the setpoint of a pool, no temperature of the room (spec 271)", () => {
    const setpoint = () => [binding("setpoint", "setpoint", "number")];
    const eqs = [
      equipment("P", "pool_heat_pump", setpoint()),
      equipment("T", "thermostat", setpoint()),
      equipment("H", "heater", setpoint()),
    ];
    expect(names(selectZoneHistoryBindings(eqs, new Set([ZONE])))).toEqual([
      "T.setpoint",
      "H.setpoint",
    ]);
  });

  it("leaves out a mode on anything but a thermostat", () => {
    const eqs = [equipment("X", "sensor", [binding("operationMode", "operation_mode", "enum")])];
    expect(selectZoneHistoryBindings(eqs, new Set([ZONE]))).toEqual([]);
  });

  it("leaves out a binding forced off", () => {
    const eqs = [
      equipment("PIR", "sensor", [binding("occupancy", "motion", "boolean", { historize: 0 })]),
    ];
    expect(selectZoneHistoryBindings(eqs, new Set([ZONE]))).toEqual([]);
  });

  it("leaves out disabled equipments and those of another zone", () => {
    const eqs = [
      equipment("Off", "sensor", [binding("temperature", "temperature")], { enabled: false }),
      equipment("Child", "sensor", [binding("temperature", "temperature")], { zoneId: "child" }),
    ];
    expect(selectZoneHistoryBindings(eqs, new Set([ZONE]))).toEqual([]);
  });
});

describe("selectZoneHistoryBindings over sub-zones (spec 235)", () => {
  const ROOT = new Set([ZONE, "floor", "room"]);

  it("keeps a sensor of a grandchild zone, not one of a sibling", () => {
    const eqs = [
      equipment("PIR chambre", "sensor", [binding("occupancy", "motion", "boolean")], {
        zoneId: "room",
      }),
      equipment("PIR voisin", "sensor", [binding("occupancy", "motion", "boolean")], {
        zoneId: "elsewhere",
      }),
    ];
    expect(names(selectZoneHistoryBindings(eqs, ROOT))).toEqual(["PIR chambre.occupancy"]);
  });

  it("leaves out a disabled equipment of a sub-zone", () => {
    const eqs = [
      equipment("PIR", "sensor", [binding("occupancy", "motion", "boolean")], {
        zoneId: "floor",
        enabled: false,
      }),
    ];
    expect(selectZoneHistoryBindings(eqs, ROOT)).toEqual([]);
  });

  it("keeps a temperature on its category, whatever its alias, as the live mean does (spec 245)", () => {
    const eqs = [
      equipment("Chauffe-eau", "water_heater", [binding("water_temperature", "temperature_water")]),
      equipment("Congélateur", "sensor", [binding("temperature", "temperature_other")]),
      equipment("THR", "sensor", [binding("room_temp", "temperature")], { zoneId: "room" }),
    ];
    expect(names(selectZoneHistoryBindings(eqs, ROOT))).toEqual(["THR.room_temp"]);
  });

  it("leaves out a weather station whole, as the live mean does (spec 245)", () => {
    const eqs = [
      equipment("Station", "weather", [
        binding("temperature_2", "temperature"),
        binding("humidity_2", "humidity"),
      ]),
    ];
    expect(selectZoneHistoryBindings(eqs, ROOT)).toEqual([]);
  });

  it("counts the power of a submeter, never the grid total", () => {
    const eqs = [
      equipment("Compteur", "main_energy_meter", [binding("power", "power")]),
      equipment("Prise", "switch", [binding("power", "power")], { zoneId: "room" }),
    ];
    expect(names(selectZoneHistoryBindings(eqs, ROOT))).toEqual(["Prise.power"]);
  });
});

describe("queryZoneHistory over sub-zones (spec 235)", () => {
  it("tags each series with its zone and names a sub-zone's offline equipment", async () => {
    const eqs = [
      equipment("PIR", "sensor", [binding("occupancy", "motion", "boolean")], {
        zoneId: "room",
        status: "offline",
      }),
    ];
    const to = new Date("2026-12-07T15:00:00Z");
    const res = await queryZoneHistory(
      {
        influxClient: makeInflux([]),
        equipments: eqs,
        zoneIds: new Set([ZONE, "room"]),
        getNights: () => [],
      },
      ZONE,
      { from: new Date(to.getTime() - 24 * H), to },
      logger,
    );
    expect(res.series.map((s) => s.zoneId)).toEqual(["room"]);
    expect(res.offline).toEqual(["PIR"]);
  });

  it("does not name an offline grid meter, whose power is not drawn", async () => {
    const eqs = [
      equipment("Compteur", "main_energy_meter", [binding("power", "power")], {
        status: "offline",
      }),
    ];
    const to = new Date("2026-12-07T15:00:00Z");
    const res = await queryZoneHistory(
      {
        influxClient: makeInflux([]),
        equipments: eqs,
        zoneIds: new Set([ZONE]),
        getNights: () => [],
      },
      ZONE,
      { from: new Date(to.getTime() - 24 * H), to },
      logger,
    );
    expect(res.offline).toEqual([]);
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
function makeInflux(capture: string[], boom?: string, empty = false): InfluxClient {
  const queryApi = {
    iterateRows(flux: string) {
      capture.push(flux);
      if (boom && flux.includes(`r.alias == "${boom}"`)) throw new Error("influx boom");
      const isLast = flux.includes("|> last()");
      return {
        async *[Symbol.asyncIterator]() {
          if (isLast || empty) return;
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
      {
        influxClient: makeInflux(capture),
        equipments: room(),
        zoneIds: new Set([ZONE]),
        getNights: nights,
      },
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
      {
        influxClient: makeInflux(capture),
        equipments: room(),
        zoneIds: new Set([ZONE]),
        getNights: nights,
      },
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
      {
        influxClient: makeInflux([], "humidity"),
        equipments: room(),
        zoneIds: new Set([ZONE]),
        getNights: nights,
      },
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
        [binding("state", "on_off_state", "boolean", { historize: 0 })],
        {
          status: "offline",
        },
      ),
    );
    const to = new Date("2026-12-07T15:00:00Z");
    const res = await queryZoneHistory(
      {
        influxClient: makeInflux([]),
        equipments: eqs,
        zoneIds: new Set([ZONE]),
        getNights: nights,
      },
      ZONE,
      { from: new Date(to.getTime() - 24 * H), to },
      logger,
    );
    expect(res.offline).toEqual(["PIR", "Spot"]);
  });

  describe("a state with nothing left in the raw bucket (#1381)", () => {
    const to = new Date("2026-12-07T15:00:00Z");
    const from = new Date(to.getTime() - 24 * H);
    const pointsOf = async (b: DataBindingWithValue, boom?: string) => {
      const res = await queryZoneHistory(
        {
          influxClient: makeInflux([], boom, boom === undefined),
          equipments: [
            equipment("PAC", "thermostat", [
              binding("state", "on_off_state", "boolean", {
                value: true,
                lastChanged: "2026-10-15T08:00:00Z",
              }),
              b,
            ]),
          ],
          zoneIds: new Set([ZONE]),
          getNights: nights,
        },
        ZONE,
        { from, to },
        logger,
      );
      return Object.fromEntries(
        res.series.map((x) => [x.category, x.points.map((p) => [p.time, p.value])]),
      );
    };
    const mode = (value: unknown, lastChanged: string | null) =>
      binding("operationMode", "generic", "enum", { value, lastChanged });

    it("shows the current one over the window, unchanged for months", async () => {
      const heat = OPERATION_MODE_VALUES.indexOf("heat");
      expect(await pointsOf(mode("heat", "2026-10-15T08:00:00Z"))).toEqual({
        on_off_state: [
          [from.toISOString(), 1],
          [to.toISOString(), 1],
        ],
        operation_mode: [
          [from.toISOString(), heat],
          [to.toISOString(), heat],
        ],
      });
    });

    it("starts at its last change when that falls inside the window", async () => {
      const res = await pointsOf(mode("cool", "2026-12-07T09:00:00Z"));
      expect(res.operation_mode[0][0]).toBe("2026-12-07T09:00:00.000Z");
    });

    it("says nothing without a value, a date, or on a later change", async () => {
      for (const b of [
        mode(null, "2026-10-15T08:00:00Z"),
        mode("heat", null),
        mode("heat", "2026-12-07T16:00:00Z"),
      ]) {
        expect((await pointsOf(b)).operation_mode).toEqual([]);
      }
    });

    it("does not cover up a failed read", async () => {
      const res = await pointsOf(mode("heat", "2026-10-15T08:00:00Z"), "operationMode");
      expect(res.operation_mode).toEqual([]);
    });
  });
});
