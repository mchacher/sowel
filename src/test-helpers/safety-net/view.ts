// ============================================================
// The equipment safety net: a house, without a database
//
// The interface's tests cannot open SQLite. They get here, from the same
// declarations and the same binding lines, the objects the API would have
// answered. `src/equipments/safety-net.test.ts` compares both, field by field,
// for every case: what the interface is tested with is what the core returns.
// ============================================================

import { METERING_CATEGORIES } from "../../shared/constants.js";
import { currentCategory, currentOrderCategory } from "../../shared/legacy-on-off.js";
import type {
  ComputedDataEntry,
  DataBindingWithValue,
  DataCategory,
  DeviceData,
  DeviceOrder,
  DeviceWithDetails,
  EquipmentType,
  EquipmentWithDetails,
  OrderBindingWithDetails,
  OrderCategory,
} from "../../shared/types.js";
import { LAMP_ORDERS, markPlugOrders, ownOnOffFirst } from "../../shared/own-on-off.js";
import { normalizeValue } from "../../shared/value-normalization.js";
import { type NetDevice, type NetDeviceName, netDevice } from "./devices.js";

export type State = "on" | "off";

/**
 * An equipment's bindings, one line each: `alias <- device.key (category)`.
 * The second device of a kind is `device#2`. When Sowel stores another
 * category than the device's: `(shutter_move, stored as pool_cover_move)`. When
 * it hides the switch of a plug that only meters (spec 264):
 * `(toggle_power, hidden)`.
 */
export interface Bindings {
  data: readonly string[];
  orders: readonly string[];
}

export interface BindingLine {
  alias: string;
  device: string;
  key: string;
  /** What the device declares, undefined when it declares none. */
  declared: string | undefined;
  /** What Sowel stores on the binding. */
  stored: string | undefined;
  /** Whether the equipment is returned without that category. */
  hidden?: boolean;
}

const LINE = /^(\S+) <- ([^.]+)\.(\S+) \(([a-z0-9_ ]+?)(?:, stored as ([a-z0-9_]+))?(, hidden)?\)$/;
const NO_CATEGORY = "no category";

export function parseLine(line: string): BindingLine {
  const match = LINE.exec(line);
  if (!match) throw new Error(`Not a binding line: ${line}`);
  const [, alias, device, key, category, stored, hidden] = match;
  const declared = category === NO_CATEGORY ? undefined : category;
  return { alias, device, key, declared, stored: stored ?? declared, hidden: hidden !== undefined };
}

export function formatLine(line: Omit<BindingLine, "stored"> & { stored?: string }): string {
  const { alias, device, key, declared, stored, hidden } = line;
  const isHidden = hidden && declared !== undefined;
  const suffix = stored !== undefined && stored !== declared ? `, stored as ${stored}` : "";
  return `${alias} <- ${device}.${key} (${declared ?? NO_CATEGORY}${suffix}${isHidden ? ", hidden" : ""})`;
}

/** The devices a set of binding lines names. */
export const devicesIn = ({ data, orders }: Bindings): string[] => [
  ...new Set([...data, ...orders].map((l) => parseLine(l).device)),
];

/** `["z2mRelay", "z2mRelay"]` are called `z2mRelay` and `z2mRelay#2`. */
export function deviceNames(devices: readonly NetDeviceName[]): string[] {
  return devices.map((name, i) => {
    const rank = devices.slice(0, i).filter((other) => other === name).length + 1;
    return rank === 1 ? name : `${name}#${rank}`;
  });
}

export const declarationOf = (deviceName: string): NetDevice =>
  netDevice(deviceName.replace(/#\d+$/, "") as NetDeviceName);

const NOW = () => new Date().toISOString();
const byAlias = (a: { alias: string }, b: { alias: string }) => (a.alias < b.alias ? -1 : 1);
const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : 1);

/** What a device sends in a state. It repeats what does not change. */
export function payloadOf(deviceName: string, state: State): Record<string, unknown> {
  const { on, off } = declarationOf(deviceName);
  return state === "on" ? on : { ...on, ...off };
}

/** What Sowel keeps of the payload a device sends. */
function storedValue(deviceName: string, key: string, state: State): unknown {
  const device = declarationOf(deviceName);
  const value = payloadOf(deviceName, state)[key] ?? null;
  const point = device.data.find((d) => d.key === key);
  if (!point) return value;
  return normalizeValue(value, point.type, point.enumValues, point.valueOn, point.valueOff).value;
}

/** The device as `GET /devices/:id` answers it. */
export function deviceView(
  name: string,
  state: State = "on",
  measuresOnly = false,
): DeviceWithDetails {
  const declared = declarationOf(name);
  const now = NOW();
  return {
    id: name,
    integrationId: "test",
    sourceDeviceId: name,
    ieeeAddress: name,
    name,
    zoneId: null,
    source: "test" as DeviceWithDetails["source"],
    status: "online",
    powerSource: "unknown",
    lastSeen: now,
    createdAt: now,
    updatedAt: now,
    ...(measuresOnly && { measuresOnly }),
    data: declared.data
      .map((d): DeviceData => ({
        id: `${name}/data/${d.key}`,
        deviceId: name,
        key: d.key,
        type: d.type,
        category: currentCategory(d.category, d.type),
        value: storedValue(name, d.key, state),
        unit: d.unit,
        lastUpdated: now,
      }))
      .sort(byKey),
    orders: declared.orders
      .map((o): DeviceOrder => ({
        id: `${name}/order/${o.key}`,
        deviceId: name,
        key: o.key,
        type: o.type,
        category: currentOrderCategory(o.category),
        min: o.min,
        max: o.max,
        ...(o.step !== undefined ? { step: o.step } : {}),
        enumValues: o.enumValues,
        unit: o.unit,
        valueOn: o.valueOn,
        valueOff: o.valueOff,
      }))
      .sort(byKey),
  };
}

/** The equipment as `GET /equipments/:id` answers it. */
export function equipmentView(
  equipment: {
    name: string;
    type: EquipmentType;
    zoneId?: string;
    measuresOnly?: readonly string[];
  },
  bindings: Bindings,
  state: State,
  /** The reading Sowel adds by itself to a gate and to a pool cover. */
  derived?: string | null,
): EquipmentWithDetails {
  const id = equipment.name;
  const now = NOW();
  const data = bindings.data.map((text): DataBindingWithValue => {
    const line = parseLine(text);
    const device = declarationOf(line.device);
    const point = device.data.find((d) => d.key === line.key);
    if (!point) throw new Error(`${text}: the device has no such reading`);
    const value = storedValue(line.device, line.key, state);
    return {
      id: `${id}/data/${line.alias}`,
      equipmentId: id,
      deviceDataId: `${line.device}/data/${line.key}`,
      alias: line.alias,
      deviceId: line.device,
      deviceName: line.device,
      key: line.key,
      type: point.type,
      category: line.stored as DataCategory,
      value,
      unit: point.unit,
      enumValues: point.enumValues,
      lastUpdated: value === null ? null : now,
      lastChanged: value === null ? null : now,
      stale: false,
    };
  });
  const orders = bindings.orders.map((text): OrderBindingWithDetails => {
    const line = parseLine(text);
    const point = declarationOf(line.device).orders.find((o) => o.key === line.key);
    if (!point) throw new Error(`${text}: the device has no such order`);
    return {
      id: `${id}/order/${line.alias}/${line.device}`,
      equipmentId: id,
      deviceOrderId: `${line.device}/order/${line.key}`,
      alias: line.alias,
      deviceId: line.device,
      deviceName: line.device,
      key: line.key,
      type: point.type,
      category: line.hidden ? undefined : (line.stored as OrderCategory | undefined),
      min: point.min,
      max: point.max,
      ...(point.step !== undefined ? { step: point.step } : {}),
      enumValues: point.enumValues,
      unit: point.unit,
    };
  });
  const isGate = equipment.type === "gate";
  const detects =
    equipment.type === "camera" &&
    devicesIn(bindings).some((name) =>
      declarationOf(name).data.some((d) => d.category === "camera_detection"),
    );
  const virtual: DataBindingWithValue[] =
    derived === undefined
      ? []
      : [
          {
            id: `virtual:${id}`,
            equipmentId: id,
            deviceDataId: "",
            alias: isGate ? "state" : "cover_state",
            deviceId: "",
            deviceName: "",
            key: isGate ? "gate_state" : "cover_state",
            type: "enum",
            category: isGate ? "gate_state" : "cover_state",
            value: derived,
            lastUpdated: now,
            lastChanged: now,
            stale: false,
          },
        ];
  // The devices speak in turn, the heat pump before the relay: with its one relay
  // the pump still runs when the water is read. Among several relays the mode
  // decides, already OFF: the water of the « on » state stays.
  const relays = bindings.data.filter((text) => parseLine(text).declared === "on_off_state");
  const water = bindings.data.map(parseLine).find((l) => l.declared === "pool_water_temperature");
  const computed: ComputedDataEntry[] =
    equipment.type === "pool_heat_pump" && water
      ? [
          {
            alias: "effective_water_temperature",
            value: storedValue(
              water.device,
              water.key,
              relays.length === 1 ? state : "on",
            ) as number,
            unit: "°C",
            category: "pool_water_temperature",
            lastUpdated: now,
          },
        ]
      : [];
  return {
    id,
    name: equipment.name,
    type: equipment.type,
    zoneId: equipment.zoneId ?? "zone",
    enabled: true,
    invertDirection: false,
    requireConfirmation: false,
    separateSupply: false,
    trackOrderOutcome: null,
    createdAt: now,
    updatedAt: now,
    ...(data.length + orders.length > 0
      ? { status: "online" }
      : {
          status: "offline",
          statusReason: { offlineDevices: [], offlineSince: null, staleBindings: [] },
        }),
    ...(detects && {
      cameraDetection: { dataId: "", kinds: ["person", "animal", "vehicle"], last: null },
    }),
    ...(computed.length > 0 && { computedData: computed }),
    dataBindings: [
      ...virtual,
      ...ownOnOffFirst(
        equipment.type,
        data.sort(byAlias),
        (device) => equipment.measuresOnly?.includes(device) ?? false,
        () => orders,
      ),
    ],
    orderBindings: markPlugOrders(equipment.type, orders.sort(byAlias), (device) => ({
      measures: declarationOf(device).data.some((d) =>
        METERING_CATEGORIES.has(currentCategory(d.category, d.type)),
      ),
      dims: declarationOf(device).orders.some((o) => LAMP_ORDERS.has(o.category ?? "")),
    })),
  };
}
