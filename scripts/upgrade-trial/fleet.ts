/**
 * The devices and the equipments of the trial's house: those of the safety net
 * (`src/test-helpers/safety-net`) and every device the published plugins declare,
 * read from the OLD version's sources. The names are then those of its time,
 * whatever the version under trial calls them.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type * as Candidates from "../../src/shared/binding-candidates.js";
import type * as Cases from "../../src/test-helpers/safety-net/cases.js";
import type * as Devices from "../../src/test-helpers/safety-net/devices.js";
import type * as View from "../../src/test-helpers/safety-net/view.js";
import type { EquipmentType } from "../../src/shared/types.js";
import { registryOf } from "./packages.js";

type Payload = Record<string, unknown>;

export interface TrialDevice {
  plugin: string;
  name: string;
  model?: string;
  ieeeAddress?: string;
  data: Devices.NetData[];
  orders: Devices.NetOrder[];
  on: Payload;
  off: Payload;
}

export interface TrialEquipment {
  name: string;
  type: EquipmentType;
  zone: string;
  /** The devices it is created with, by name. */
  devices: string[];
  /** The channel chosen in the form. */
  pick?: string;
  /** Bound line by line instead, as `alias, device, key`. */
  lines?: { data: Line[]; orders: Line[] };
  /** Devices used for their measures only (spec 263). */
  measuresOnly?: string[];
}
type Line = { alias: string; device: string; key: string };

/** Where the recipes, the buttons and the modes act. The other rooms hold one type each. */
export const HALL_ZONE = "Hall";

/** The equipments of the hall, one device each. */
export const HALL = {
  motion: ["sensor", "z2mMotion"],
  contact: ["sensor", "z2mContact"],
  button: ["button", "z2mButton"],
  light: ["light_onoff", "z2mRelay"],
  dimmer: ["light_dimmable", "z2mDimmer"],
  "second light": ["light_onoff", "tasmotaRelay"],
  shutter: ["shutter", "z2mShutter"],
  cover: ["pool_cover", "tasmotaShutter"],
  gate: ["gate", "loraGate"],
  display: ["display", "energyDisplay"],
  washer: ["washing_machine", "samsungWasher"],
  "metered washer": ["washing_machine", "z2mPlug"],
  heater: ["heater", "z2mPilotWire"],
  "relay heater": ["heater", "z2mRelay"],
  thermostat: ["thermostat", "panasonicAc"],
  "pool heat pump": ["pool_heat_pump", "poolHeatPump"],
  "pool pump": ["pool_pump", "z2mRelay"],
  "water heater": ["water_heater", "z2mPlug"],
  valve: ["water_valve", "z2mValve"],
  plug: ["switch", "z2mPlug"],
  "room probe": ["sensor", "z2mClimate"],
  station: ["weather", "netatmoOutdoor"],
  panel: ["solar_panel", "enphaseInverter"],
  charger: ["ev_charger", "depowCharger"],
  car: ["electric_vehicle", "renaultCar"],
  ventilation: ["vmc", "z2mTwoRelays"],
} as const satisfies Record<string, readonly [EquipmentType, Devices.NetDeviceName]>;
export const SOLAR_TANK = "hall solar tank";
export type HallName = keyof typeof HALL | "solar tank";

/** What a published device becomes in the house, when its declaration does not say it at once. */
const PUBLISHED_AS: Record<string, EquipmentType> = {
  "simulator/pool_heat_pump": "pool_heat_pump",
  "simulator/pool_cover": "pool_cover",
  "simulator/gate": "gate",
  "simulator/valve": "water_valve",
  "simulator/heater": "heater",
  "simulator/metered_appliance": "washing_machine",
  "simulator/button": "button",
  "simulator/outdoor_module": "weather",
  "simulator/rain_gauge": "weather",
  "simulator/wind_gauge": "weather",
  "simulator/forecast": "weather_forecast",
  "weather-forecast/forecast": "weather_forecast",
  "lora2mqtt/gate": "gate",
  "somfy-rts/gate": "gate",
  "esphome/button": "button",
  "miele/washing machine": "washing_machine",
  "smartthings/Samsung Washer": "washing_machine",
  "smartthings/Samsung TV": "media_player",
  "polytropic_master/heat pump": "pool_heat_pump",
  "renault/car": "electric_vehicle",
  "tuya/ev charger": "ev_charger",
  "displays/display": "display",
  "nut/ups": "ups",
  "netatmo_camera/NOC": "camera",
  "netatmo_camera/NPC": "camera",
  "netatmo_camera/NOC2": "camera",
};

function typeOf(id: string, { orders }: Pick<Devices.NetDevice, "data" | "orders">): EquipmentType {
  const accepts = (...categories: string[]) =>
    orders.some((o) => categories.includes(o.category ?? ""));
  if (PUBLISHED_AS[id]) return PUBLISHED_AS[id];
  if (accepts("shutter_move", "set_shutter_position")) return "shutter";
  if (accepts("set_setpoint")) return "thermostat";
  if (accepts("set_brightness")) return "light_dimmable";
  if (accepts("light_toggle", "toggle_power")) return "switch";
  return "sensor";
}

/** Something a device could send for that point. */
function example(point: Devices.NetData, state: "on" | "off"): unknown {
  const on = state === "on";
  switch (point.type) {
    case "boolean":
      return (on ? point.valueOn : point.valueOff) ?? on;
    case "enum":
      return point.enumValues ? point.enumValues.at(on ? 0 : -1) : on ? "ON" : "OFF";
    case "number":
      return on ? 42 : 7;
    case "text":
      return `${point.key} ${state}`;
    default:
      return undefined;
  }
}

/** « zigbee2mqtt 2.13.1, src/… » is what `zigbee2mqtt` declares; the rest, a plugin of nobody's. */
function pluginOf(from: string, known: ReadonlySet<string>): string {
  const [first] = from.split(/[ ,]/);
  return known.has(first) ? first : "homemade";
}

export async function fleetOf(old: string): Promise<{
  devices: TrialDevice[];
  equipments: TrialEquipment[];
  candidates: typeof Candidates.computeBindingCandidates;
}> {
  const load = (path: string) => import(join(old, path)) as Promise<unknown>;
  const net = "src/test-helpers/safety-net";
  if (!existsSync(join(old, net, "cases.ts"))) {
    throw new Error(
      `${old} has no safety net (${net}): the oldest version to start from is 1.109.0`,
    );
  }
  const { netDevice } = (await load(`${net}/devices.ts`)) as typeof Devices;
  const { CASES, INSTALLED } = (await load(`${net}/cases.ts`)) as typeof Cases;
  const { deviceNames, devicesIn, parseLine } = (await load(`${net}/view.ts`)) as typeof View;
  const { computeBindingCandidates } = (await load(
    "src/shared/binding-candidates.ts",
  )) as typeof Candidates;
  const published = JSON.parse(
    readFileSync(join(old, "src/shared/__fixtures__/plugin-declarations.json"), "utf8"),
  ) as Record<string, { devices: Record<string, Pick<TrialDevice, "data" | "orders">> }>;
  const plugins = registryOf(old).filter((p) => p.type === "integration");
  const known = new Set([...plugins.map((p) => p.id), "zendure"]);

  const devices: TrialDevice[] = [];
  const equipments: TrialEquipment[] = [];
  /** Each equipment has its own devices: an order then names who received it. */
  const own = (equipment: string, kind: string) => {
    const name = `${equipment} / ${kind}`;
    const { from, data, orders, on, off } = netDevice(
      kind.replace(/#\d+$/, "") as Devices.NetDeviceName,
    );
    devices.push({ plugin: pluginOf(from, known), name, data, orders, on, off });
    return name;
  };

  for (const [name, [type, kind]] of Object.entries(HALL)) {
    equipments.push({
      name: `hall ${name}`,
      type,
      zone: HALL_ZONE,
      devices: [own(`hall ${name}`, kind)],
    });
  }
  // The mains and the solar relay of one tank: no order may take one for the other.
  const tank = own(SOLAR_TANK, "z2mTwoRelays");
  const channels = [
    { alias: "state", device: tank, key: "state_l1" },
    { alias: "solar", device: tank, key: "state_l2" },
  ];
  equipments.push({
    name: SOLAR_TANK,
    type: "water_heater",
    zone: HALL_ZONE,
    devices: [],
    lines: {
      data: channels.map((c) => (c.alias === "solar" ? { ...c, alias: "solar_state" } : c)),
      orders: channels,
    },
  });
  // The water of a pool is believed while the filtration pump runs, and only then.
  for (const pump of ["running", "stopped"] as const) {
    const name = `heat pump, filtration ${pump}`;
    const probe = own(name, "poolHeatPump");
    const relay = own(name, "z2mRelay");
    const { data, on, off } = devices.at(-1)!;
    const [{ key }] = data.filter((d) => d.category === "on_off_state");
    const says = pump === "running" ? on : off;
    Object.assign(devices.at(-1)!, { on: says, off: says });
    const point = (alias: string, of: string) => ({ alias, device: probe, key: of });
    equipments.push({
      name,
      type: "pool_heat_pump",
      zone: "Room of pool_heat_pump",
      devices: [],
      lines: {
        data: [
          point("temperature", "water_temperature"),
          point("mode", "mode"),
          { alias: "state", device: relay, key },
        ],
        orders: [point("setpoint", "setpoint")],
      },
    });
  }
  for (const { name, type, devices: kinds, pick } of CASES) {
    const names = deviceNames(kinds).map((kind) => own(name, kind));
    equipments.push({ name, type, zone: `Room of ${type}`, devices: names, ...(pick && { pick }) });
  }
  for (const { name, type, bindings, measuresOnly } of INSTALLED) {
    for (const kind of devicesIn(bindings)) own(name, kind);
    const line = (text: string): Line => {
      const { alias, device, key } = parseLine(text);
      return { alias, device: `${name} / ${device}`, key };
    };
    equipments.push({
      name,
      type,
      zone: `Room of ${type}`,
      devices: [],
      lines: { data: bindings.data.map(line), orders: bindings.orders.map(line) },
      ...(measuresOnly && { measuresOnly: measuresOnly.map((d) => `${name} / ${d}`) }),
    });
  }
  for (const [plugin, { devices: declared }] of Object.entries(published)) {
    // What a recipe computes is declared by the recipe, not by a device.
    if (!known.has(plugin)) continue;
    for (const [kind, { data, orders }] of Object.entries(declared)) {
      const name = `published ${plugin} ${kind}`;
      const payload = (state: "on" | "off") =>
        Object.fromEntries(
          data.map((d) => [d.key, example(d, state)]).filter(([, value]) => value !== undefined),
        ) as Payload;
      devices.push({ plugin, name, data, orders, on: payload("on"), off: payload("off") });
      const type = typeOf(`${plugin}/${kind}`, { data, orders });
      equipments.push({ name, type, zone: `Room of ${type}`, devices: [name] });
    }
  }
  return { devices, equipments, candidates: computeBindingCandidates };
}
