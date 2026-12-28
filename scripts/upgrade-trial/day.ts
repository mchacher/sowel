/**
 * One day of the house on one version: what the API answers, then what each
 * command, mode, button and event sends to the devices. The same day is lived on
 * each version, and the records are compared.
 *
 * A record is a flat list, `path -> value`, with names for ids: a difference
 * reads by itself.
 */
import type {
  ButtonActionBinding,
  EquipmentWithDetails,
  ModeWithDetails,
  OrderBindingWithDetails,
  RecipeInstance,
  SavedChart,
  Zone,
} from "../../src/shared/types.js";
import type { FakeBroker, FakeInflux } from "./stand-ins.js";
import type { Sowel } from "./sowel.js";

export type DayRecord = Map<string, string>;

const TIME = /\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?/g;
/** What changes at every run, whatever the version. */
const VOLATILE = new Set([
  "lastUpdated",
  "lastChanged",
  "lastSeen",
  "createdAt",
  "updatedAt",
  "freshnessBudgetMs",
  "stale",
  "staleBindings",
  "since",
]);

/** Every leaf of a value, an entry of a list named by what identifies it. */
export function flatten(record: DayRecord, path: string, value: unknown): void {
  if (value === undefined) return;
  if (value === null || typeof value !== "object") {
    record.set(path, JSON.stringify(value).replace(TIME, "<time>"));
    return;
  }
  const seen = new Map<string, number>();
  for (const [key, child] of Object.entries(value)) {
    if (VOLATILE.has(key)) continue;
    let name = key;
    if (Array.isArray(value)) {
      const c = child as Record<string, string> | null;
      name = String(c?.alias ?? c?.intent ?? c?.name ?? c?.key ?? key);
      const rank = (seen.get(name) ?? 0) + 1;
      seen.set(name, rank);
      if (rank > 1) name += `#${rank}`;
    }
    flatten(record, `${path} > ${name}`, child);
  }
}

const byName = <T extends { id: string; name: string }>(list: readonly T[]): Map<string, T> => {
  const times = new Map<string, number>();
  for (const { name } of list) times.set(name, (times.get(name) ?? 0) + 1);
  return new Map(
    list.map((x) => [times.get(x.name)! > 1 ? `${x.name} (${x.id.slice(0, 8)})` : x.name, x]),
  );
};

type Device = {
  id: string;
  name: string;
  integrationId: string;
  data: { key: string; type: string; category: string }[];
  orders: { key: string; category?: string }[];
};

/** Everything the API says of the house at that moment. */
async function look(sowel: Sowel, record: DayRecord, moment: string): Promise<void> {
  const equipments = await sowel.api<EquipmentWithDetails[]>("GET", "/equipments");
  for (const [name, e] of byName(equipments)) {
    const at = `${moment} > equipment ${name}`;
    const { dataBindings, orderBindings, computedData, ...rest } = e;
    flatten(record, at, rest);
    // By role: in a list, one less would move all those that follow.
    for (const alias of rest.statusReason?.staleBindings ?? []) {
      record.set(`${at} > stale > ${alias}`, "true");
    }
    flatten(record, `${at} > data`, dataBindings);
    flatten(record, `${at} > orders`, orderBindings);
    flatten(record, `${at} > computed`, computedData ?? []);
    // Several readers take the first that fits.
    flatten(record, `${at} > data order`, dataBindings.map((b) => b.alias).join(", "));
    flatten(record, `${at} > orders order`, orderBindings.map((b) => b.alias).join(", "));
  }
  const zones = byName(flatZones(await sowel.api<Tree[]>("GET", "/zones")));
  const totals = await sowel.api<Record<string, Record<string, unknown>>>(
    "GET",
    "/zones/aggregation",
  );
  for (const [name, zone] of zones) {
    const { unavailableEquipmentsByCategory: _, ...rest } = totals[zone.id] ?? {};
    // Listed under each category: who is missing is what counts, not under which name.
    const { unavailableEquipmentNamesByCategory: missing = {}, ...total } = rest;
    flatten(record, `${moment} > zone ${name}`, total);
    const names = new Set(Object.values(missing as Record<string, string[]>).flat());
    flatten(record, `${moment} > zone ${name} > unavailable`, [...names].sort().join(", "));
  }
}

type Tree = Zone & { children?: Tree[] };
const flatZones = (zones: readonly Tree[]): Tree[] =>
  zones.flatMap((z) => [z, ...flatZones(z.children ?? [])]);

/** What is stored and does not move with the devices. */
async function lookAtSettings(sowel: Sowel, record: DayRecord): Promise<void> {
  const devices = await sowel.api<Device[]>("GET", "/devices");
  for (const [name, { data, orders, ...rest }] of byName(devices)) {
    flatten(record, `device ${name}`, rest);
    for (const { key, type, category } of data) {
      flatten(record, `device ${name} > data > ${key}`, { type, category });
    }
    for (const { key, category } of orders) {
      flatten(record, `device ${name} > orders > ${key}`, { category: category ?? null });
    }
  }
  flatten(record, "modes", await sowel.api("GET", "/modes"));
  flatten(record, "charts", await sowel.api("GET", "/charts"));
  flatten(record, "tiles", await sowel.api("GET", "/dashboard/widgets"));
  flatten(record, "publishers", await sowel.api("GET", "/mqtt-publishers"));
  flatten(record, "notifications", await sowel.api("GET", "/notification-publishers"));
  flatten(record, "recipes", await sowel.api("GET", "/recipes"));
}

async function lookAtRecipes(sowel: Sowel, record: DayRecord, moment: string): Promise<void> {
  const instances = await sowel.api<RecipeInstance[]>("GET", "/recipe-instances");
  const ranks = new Map<string, number>();
  for (const instance of instances) {
    const rank = (ranks.get(instance.recipeId) ?? 0) + 1;
    ranks.set(instance.recipeId, rank);
    flatten(record, `${moment} > recipe ${instance.recipeId} ${rank}`, instance);
  }
}

/** The values to try on an order: both of a switch, the ends of a list or of a range. */
function tries(order: OrderBindingWithDetails): unknown[] {
  switch (order.type) {
    case "boolean":
      return [true, false];
    case "enum":
      return order.enumValues?.length ? [order.enumValues[0], order.enumValues.at(-1)] : ["ON"];
    case "number":
      return [order.max !== undefined ? order.max : 20];
    default:
      return ["ON"];
  }
}

const ZONE_ORDERS: [key: string, value?: unknown][] = [
  ["allLightsOn"],
  ["allLightsOff"],
  ["allLightsBrightness", 64],
  ["allShuttersOpen"],
  ["allShuttersStop"],
  ["allShuttersClose"],
  ["allAwningsRetract"],
  ["allAwningsExtend"],
  ["allWindowsOpen"],
  ["allWindowsClose"],
  ["allThermostatsPowerOn"],
  ["allThermostatsPowerOff"],
  ["allThermostatsSetpoint", 19],
  ["allHeatersMode", "eco"],
];

export interface Around {
  influx: FakeInflux;
  broker: FakeBroker;
  /** The orders the Solite box received so far. */
  boxOrders: () => string[];
}

export async function liveOneDay(sowel: Sowel, around: Around): Promise<DayRecord> {
  const record: DayRecord = new Map();
  const { influx, broker } = around;
  influx.take();

  // What the database alone gives, before any device speaks: a battery sensor
  // may be silent for hours after the update.
  await sowel.settled();
  await look(sowel, record, "before any device speaks");
  flatten(record, "at the start > sent", count(sowel.orders.map(written).sort()));

  /** What an event of the house sets off: orders, messages, notifications. */
  const reactions = async (what: string, act: () => Promise<unknown>): Promise<void> => {
    broker.take();
    sowel.notified = [];
    const sent = await sowel.reaching(act);
    await sowel.settled();
    flatten(record, `${what} > sent`, count(sent));
    record.set(`${what} > notified`, JSON.stringify(sowel.notified.sort()));
    // The broker listens in another process: let the last message arrive.
    await new Promise((done) => setTimeout(done, 100));
    const last = new Map(broker.take().map((m) => [m.slice(0, m.indexOf("{")), m]));
    flatten(record, `${what} > published`, [...last.values()].map(withoutTime).sort());
  };

  await reactions("the plugins declare their devices", () => sowel.tell({ declare: true }));
  await lookAtSettings(sowel, record);
  await reactions("everything off", () => sowel.tell({ report: "off" }));
  await look(sowel, record, "off");
  await reactions("everything on", () => sowel.tell({ report: "on" }));
  await look(sowel, record, "on");
  await lookAtRecipes(sowel, record, "on");

  // ------------------------------------------------------------- Commands
  const equipments = byName(await sowel.api<EquipmentWithDetails[]>("GET", "/equipments"));
  for (const [name, e] of equipments) {
    for (const order of e.orderBindings) {
      for (const value of tries(order)) {
        const at = around.boxOrders().length;
        let answer = 0;
        const sent = await sowel.reaching(async () => {
          const path = `/equipments/${e.id}/orders/${encodeURIComponent(order.alias)}`;
          answer = (await sowel.call("POST", path, { value })).status;
        });
        const reached = [...sent, ...around.boxOrders().slice(at)];
        const what = `command > ${name} > ${order.alias} of ${order.deviceName}=${JSON.stringify(value)}`;
        record.set(what, reached.join(" and ") || `nothing (${answer})`);
      }
    }
  }
  for (const state of ["on", "off"] as const) {
    await sowel.tell({ report: state });
    for (const [name, e] of equipments) {
      const { intents = [] } = await sowel.api<{ intents?: Intent[] }>(
        "GET",
        `/equipments/${e.id}`,
      );
      for (const { intent, values, min } of intents) {
        const value = values?.[0] ?? min;
        const sent = await sowel.reaching(() =>
          sowel.call("POST", `/equipments/${e.id}/intent`, {
            intent,
            ...(value !== undefined && { value }),
          }),
        );
        record.set(`intent when ${state} > ${name} > ${intent}`, sent.join(" and ") || "nothing");
      }
    }
  }

  // ------------------------------------------------- Zones, modes, buttons
  await sowel.tell({ report: "on" });
  for (const [name, zone] of byName(flatZones(await sowel.api<Tree[]>("GET", "/zones")))) {
    for (const [key, value] of ZONE_ORDERS) {
      const sent = await sowel.reaching(() =>
        sowel.call("POST", `/zones/${zone.id}/orders/${key}`, value === undefined ? {} : { value }),
      );
      flatten(record, `zone order > ${name} > ${key}`, count(sent));
    }
  }
  for (const [name, mode] of byName(await sowel.api<ModeWithDetails[]>("GET", "/modes"))) {
    await reactions(`mode ${name} on`, () => sowel.call("POST", `/modes/${mode.id}/activate`));
    await reactions(`mode ${name} off`, () => sowel.call("POST", `/modes/${mode.id}/deactivate`));
  }
  const devices = new Map((await sowel.api<Device[]>("GET", "/devices")).map((d) => [d.id, d]));
  for (const [name, e] of equipments) {
    if (e.type !== "button") continue;
    const actions = await sowel.api<ButtonActionBinding[]>(
      "GET",
      `/equipments/${e.id}/action-bindings`,
    );
    const reading = e.dataBindings.find((b) => b.category === "action") ?? e.dataBindings[0];
    const device = reading && devices.get(reading.deviceId);
    if (!device) continue;
    const pressed = new Set(["single", ...actions.map((a) => a.actionValue)]);
    for (const value of pressed) {
      await reactions(`button ${name} ${value}`, () =>
        sowel.tell({
          send: {
            plugin: device.integrationId,
            device: device.name,
            payload: { [reading.key]: value },
          },
        }),
      );
    }
  }
  await lookAtRecipes(sowel, record, "at the end");

  const names = new Map([...equipments].map(([name, e]) => [e.id, name]));
  // A charted role that has no reading any more draws nothing.
  const roles = new Set(
    [...equipments.values()].flatMap((e) => e.dataBindings.map((b) => `${e.id}/${b.alias}`)),
  );
  for (const { name, config } of await sowel.api<SavedChart[]>("GET", "/charts")) {
    for (const { equipmentId, alias } of config.series) {
      record.set(
        `chart ${name} > ${names.get(equipmentId) ?? equipmentId}/${alias}`,
        roles.has(`${equipmentId}/${alias}`) ? "read" : "lost",
      );
    }
  }

  const errors = sowel.errors();
  await sowel.stop();
  for (const [series, category] of seriesOf(influx.take())) {
    const [id, ...alias] = series.split("/");
    record.set(
      `history > ${names.get(id) ?? id} > ${alias.join("/")} > category`,
      JSON.stringify(category),
    );
  }
  for (const error of errors) record.set(`error > ${error}`, '"logged"');
  return record;
}

type Intent = { intent: string; values?: unknown[]; min?: number };

const written = (o: { device: string; key: string; value: unknown }) =>
  `${o.device}.${o.key}=${JSON.stringify(o.value)}`;

const withoutTime = (message: string) => message.replace(TIME, "<time>");

/** `order -> how many times`: a long list compares line by line. */
function count(sent: readonly string[]): Record<string, number> {
  const times: Record<string, number> = {};
  for (const order of sent) times[order] = (times[order] ?? 0) + 1;
  return times;
}

/** The curves written, and the category each one carries. */
function seriesOf(lines: readonly string[]): Map<string, string> {
  const series = new Map<string, Set<string>>();
  for (const line of lines) {
    if (!line.startsWith("equipment_data,")) continue;
    const tags = Object.fromEntries(
      line
        .slice(0, line.search(/(?<!\\) /))
        .split(/(?<!\\),/)
        .slice(1)
        .map((tag) => tag.split("=") as [string, string]),
    );
    const key = `${tags.equipmentId}/${tags.alias}`;
    series.set(key, (series.get(key) ?? new Set()).add(tags.category));
  }
  return new Map([...series].map(([key, categories]) => [key, [...categories].sort().join(", ")]));
}
