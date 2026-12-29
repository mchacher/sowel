/**
 * The house the trial builds on the old version, through its public API: every
 * equipment of the fleet, and one of each thing that names a role, a zone or an
 * equipment (modes, buttons, charts, publishers, tiles, recipes, a Solite box).
 */
import type { EquipmentWithDetails, EquipmentType } from "../../src/shared/types.js";
import { type fleetOf, HALL_ZONE, type HallName } from "./fleet.js";
import { PORTS, type Sowel } from "./sowel.js";

type Fleet = Awaited<ReturnType<typeof fleetOf>>;
interface Device {
  id: string;
  name: string;
  data: { id: string; key: string; type: string; category: string }[];
  orders: { id: string; key: string; type: string; category?: string }[];
}

/** A house has one of each: the safety net's second one is left out. */
const ONE_PER_HOUSE: ReadonlySet<EquipmentType> = new Set([
  "main_energy_meter",
  "energy_production_meter",
]);

/** The settings of a recipe instance. An equipment of the hall is called by its name there. */
type Params = (id: (name: HallName | "main meter") => string) => Record<string, unknown>;

/**
 * One instance of every published recipe. Those the events of the trial set off
 * come first; the others follow a clock, and are only seen starting, at the same
 * hour in each version.
 */
const RECIPES: Record<string, Params[]> = {
  "switch-light": [(id) => ({ lights: [id("second light")], buttons: [id("button")] })],
  "motion-light": [(id) => ({ lights: [id("light")], timeout: "10m" })],
  "motion-light-dimmable": [(id) => ({ lights: [id("dimmer")], timeout: "10m", brightness: 200 })],
  "presence-display": [(id) => ({ displays: [id("display")], absence_threshold: "5m" })],
  "state-trigger-light": [
    (id) => ({
      trigger: id("gate"),
      stateValue: "open",
      lights: [id("second light")],
      duration: "5m",
      nightOnly: false,
    }),
  ],
  "state-watch": [
    (id) => ({ equipment: id("gate"), dataKey: "state", watchValue: "open" }),
    (id) => ({ equipment: id("washer"), dataKey: "state", watchValue: "running" }),
    (id) => ({ equipment: id("pool heat pump"), dataKey: "mode", watchValue: "SMART" }),
    (id) => ({ equipment: id("cover"), dataKey: "cover_state", watchValue: "OPEN" }),
    (id) => ({ equipment: id("contact"), dataKey: "contact", watchValue: "false" }),
    (id) => ({ equipment: id("light"), dataKey: "state", watchValue: "true", delay: "10m" }),
  ],
  "appliance-cycle": [
    (id) => ({ equipment: id("metered washer"), startW: 15, endW: 10, endDelay: "5m" }),
  ],
  "auto-off": [(id) => ({ equipments: [id("relay heater"), id("plug")], duration: "30m" })],
  "auto-watering": [
    (id) => ({ valves: [id("valve")], slot1_time: "06:00", slot1_duration: 10, slot1_days: [] }),
  ],
  "ev-charge-smart": [
    (id) => ({
      charger: id("charger"),
      vehicles: [id("car")],
      target_soc: 80,
      min_soc: 30,
      departure: "07:30",
      max_current: 16,
      charge_current: 10,
    }),
  ],
  freecooling: [() => ({ offsetMinutes: 120 })],
  "heater-schedule": [
    (id) => ({
      heaters: [id("heater")],
      defaultMode: "eco",
      weekdayCount: "1",
      weekday1_start: "09:00",
      weekday1_end: "20:00",
      weekday1_mode: "comfort",
      weekendCount: "same",
    }),
  ],
  "pool-pump-schedule": [
    (id) => ({
      pump: id("pool pump"),
      waterTempSensor: id("pool heat pump"),
      heater: id("pool heat pump"),
      slot1_start: "09:00",
      slot1_end: "20:00",
    }),
  ],
  "presence-heater": [(id) => ({ heaters: [id("relay heater")], timeout: "30m" })],
  "presence-thermostat": [
    (id) => ({
      thermostat: id("thermostat"),
      comfortTemp: 21,
      ecoTemp: 17,
      timeout: "30m",
      cocoonTemp: 23,
      buttons: [id("button")],
    }),
  ],
  "runtime-guard": [
    (id) => ({ equipment: id("plug"), powerKey: "power", threshold: 10, maxRuntime: "2h" }),
  ],
  "schedule-on-off": [
    (id) => ({
      equipments: [id("water heater"), id("valve")],
      slot1_start_kind: "time",
      slot1_start_time: "09:00",
      slot1_end_kind: "time",
      slot1_end_time: "20:00",
    }),
  ],
  "smart-cooling": [
    (id) => ({
      pac: id("thermostat"),
      gridMeter: id("main meter"),
      weather: id("station"),
      indoorSensor: id("room probe"),
    }),
  ],
  "smart-socket-heating": [
    (id) => ({ heaters: [id("plug")], comfortTemp: 20, ecoTemp: 17, timeout: "30m" }),
  ],
  "sunbath-shutters": [
    (id) => ({
      shutters: [id("shutter")],
      solarMeter: id("panel"),
      sunnyPower: 200,
      outdoorSensor: id("station"),
      absence: "motion",
    }),
  ],
  "vmc-humidity": [(id) => ({ vmc: id("ventilation"), sensors: [id("room probe")] })],
  "water-heater-solar": [(id) => ({ heater: id("solar tank") })],
};

export interface Unbuilt {
  what: string;
  why: string;
}

export async function buildHouse(
  sowel: Sowel,
  { equipments, candidates }: Fleet,
  recipeIds: readonly string[],
  boxCode: string,
): Promise<{ refused: Unbuilt[]; untested: Unbuilt[] }> {
  const refused: Unbuilt[] = [];
  /** A recipe this file does not know how to set up: nothing is wrong with the house. */
  const untested: Unbuilt[] = [];
  const post = <T = { id: string }>(path: string, body: unknown) =>
    sowel.api<T>("POST", path, body);

  await sowel.api("PUT", "/settings", { "home.latitude": "48.85", "home.longitude": "2.35" });
  const house = (await post("/zones", { name: "House" })).id;
  const zones = new Map<string, string>();
  for (const name of new Set([HALL_ZONE, ...equipments.map((e) => e.zone)])) {
    zones.set(name, (await post("/zones", { name, parentId: house })).id);
  }
  const hallZone = zones.get(HALL_ZONE)!;

  // -------------------------------------------------------------- Equipments
  const devices = new Map(
    (await sowel.api<Device[]>("GET", "/devices")).map((d) => [d.name, d] as const),
  );
  const deviceOf = (name: string): Device => {
    const device = devices.get(name);
    if (!device) throw new Error(`The device "${name}" was declared and is not in Sowel`);
    return device;
  };
  const ids = new Map<string, string>();
  const create = async (body: { type: EquipmentType } & Record<string, unknown>) => {
    // A house has one battery: the next one takes the place of a disabled one.
    if (body.type === "home_battery" && ids.has("battery of the house")) {
      await sowel.api("PUT", `/equipments/${ids.get("battery of the house")}`, { enabled: false });
    }
    return (await post<EquipmentWithDetails>("/equipments", body)).id;
  };
  const unique = new Set<EquipmentType>();
  for (const e of equipments) {
    if (ONE_PER_HOUSE.has(e.type)) {
      if (unique.has(e.type)) continue;
      unique.add(e.type);
    }
    const body = { name: e.name, type: e.type, zoneId: zones.get(e.zone) };
    if (e.lines) {
      const id = await create(body);
      ids.set(e.name, id);
      for (const { alias, device, key } of e.lines.data) {
        const deviceDataId = deviceOf(device).data.find((d) => d.key === key)!.id;
        await post(`/equipments/${id}/data-bindings`, { deviceDataId, alias });
      }
      for (const { alias, device, key } of e.lines.orders) {
        const deviceOrderId = deviceOf(device).orders.find((o) => o.key === key)!.id;
        await post(`/equipments/${id}/order-bindings`, { deviceOrderId, alias });
      }
      for (const device of e.measuresOnly ?? []) {
        await sowel.api("PUT", `/devices/${deviceOf(device).id}`, { measuresOnly: true });
      }
      continue;
    }
    const own = e.devices.map(deviceOf);
    const channels = Object.fromEntries(
      own
        .filter(({ data, orders }) =>
          candidates(e.type, data as never, orders as never).some((c) => c.id === e.pick),
        )
        .map(({ id }) => [id, e.pick]),
    );
    ids.set(
      e.name,
      await create({ ...body, deviceIds: own.map((d) => d.id), ...(e.pick && { channels }) }),
    );
  }
  const hall = (name: HallName | "main meter") => ids.get(`hall ${name}`) ?? ids.get(name)!;

  // ------------------------------------------------- What names a role or a zone
  const all = await sowel.api<EquipmentWithDetails[]>("GET", "/equipments");
  const inHall = all.filter((e) => e.name.startsWith("hall "));

  const away = (await post("/modes", { name: "Away", description: "Everything off" })).id;
  const evening = (await post("/modes", { name: "Evening" })).id;
  const order = (name: HallName, orderAlias: string, value: unknown) => ({
    type: "order",
    equipmentId: hall(name),
    orderAlias,
    value,
  });
  await sowel.api("PUT", `/modes/${away}/impacts/${hallZone}`, {
    actions: [
      order("light", "state", false),
      order("shutter", "state", "CLOSE"),
      order("thermostat", "setpoint", 17),
      order("pool heat pump", "setpoint", 20),
      order("valve", "state", false),
      order("heater", "pilot_wire_mode", "eco"),
    ],
  });
  await sowel.api("PUT", `/modes/${evening}/impacts/${hallZone}`, {
    actions: [
      order("dimmer", "brightness", 80),
      order("display", "wake", true),
      order("charger", "charge", true),
      order("gate", "command", "ON"),
    ],
  });

  const press = (actionValue: string, effectType: string, config: object) =>
    post(`/equipments/${hall("button")}/action-bindings`, { actionValue, effectType, config });
  await press("double", "equipment_order", {
    equipmentId: hall("pool pump"),
    orderAlias: "state",
    value: true,
  });
  await press("double", "mode_activate", { modeId: evening });
  await press("long", "zone_order", { zoneId: hallZone, orderKey: "allShuttersClose" });

  await post("/charts", {
    name: "The hall",
    config: {
      period: "day",
      date: "2026-12-28",
      series: inHall.flatMap((e) =>
        e.dataBindings.map(({ alias }) => ({ equipmentId: e.id, alias })),
      ),
    },
  });

  const brokerId = (
    await post("/mqtt-brokers", { name: "Trial", url: `mqtt://127.0.0.1:${PORTS.broker}` })
  ).id;
  const publisher = (await post("/mqtt-publishers", { name: "Hall", brokerId, topic: "hall" })).id;
  for (const e of inHall) {
    for (const alias of new Set(e.dataBindings.map((b) => b.alias))) {
      await post(`/mqtt-publishers/${publisher}/mappings`, {
        publishKey: `${e.name}.${alias}`.replaceAll(" ", "_"),
        sourceType: "equipment",
        sourceId: e.id,
        sourceKey: alias,
      });
    }
  }
  for (const sourceKey of ["motion", "temperature", "humidity", "openDoors", "lightsOn"]) {
    await post(`/mqtt-publishers/${publisher}/mappings`, {
      publishKey: `zone.${sourceKey}`,
      sourceType: "zone",
      sourceId: hallZone,
      sourceKey,
    });
  }

  const phone = (
    await post("/notification-publishers", {
      name: "Phone",
      channelType: "telegram",
      channelConfig: { botToken: "trial", chatId: "trial" },
    })
  ).id;
  const watched: [HallName, string][] = [
    ["gate", "state"],
    ["cover", "cover_state"],
    ["washer", "state"],
    ["contact", "contact"],
    ["pool heat pump", "mode"],
    ["car", "plugged"],
    ["charger", "status"],
  ];
  for (const [name, sourceKey] of watched) {
    await post(`/notification-publishers/${phone}/mappings`, {
      message: `${name} ${sourceKey}`,
      sourceType: "equipment",
      sourceId: hall(name),
      sourceKey,
      throttleMs: 0,
    });
  }

  for (const e of inHall) {
    await post("/dashboard/widgets", { type: "equipment", equipmentId: e.id });
  }

  // ----------------------------------------------------------------- Recipes
  for (const recipeId of recipeIds) {
    const instances = RECIPES[recipeId];
    if (!instances) {
      untested.push({ what: `recipe ${recipeId}`, why: "give it an instance in house.ts" });
      continue;
    }
    for (const params of instances) {
      const answer = await sowel.call("POST", "/recipe-instances", {
        recipeId,
        params: { zone: hallZone, ...params(hall) },
      });
      if (answer.status !== 201) {
        untested.push({ what: `recipe ${recipeId}`, why: JSON.stringify(answer.body) });
      }
    }
  }

  // -------------------------------------------------------------- Solite box
  await post("/annexes", {
    address: `http://127.0.0.1:${PORTS.box}`,
    code: boxCode,
    name: "Annex",
    parentZoneId: house,
  });
  return { refused, untested };
}
