/**
 * Spec 258, slice D (AC5): the bill read through the real routes equals what
 * the simulated house truly bought, priced minute by minute.
 *
 * The house runs the real writers. A small stand-in for InfluxDB answers the
 * routes' queries from the points they wrote.
 */
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "../../core/logger.js";
import { TariffVersionStore } from "../../energy/tariff-version-store.js";
import {
  clearDay,
  HomeEnergySim,
  type HomeEnergySimOptions,
} from "../../test-helpers/home-energy-sim.js";
import { createMigratedTestDb } from "../../test-helpers/migrations.js";
import type {
  EnergyBilanResponse,
  EnergyHistoryResponse,
  TariffConfig,
} from "../../shared/types.js";
import { registerEnergyRoutes } from "./energy.js";

const logger = createLogger("silent").logger;
/** The first of a month, so that the month's points are the days simulated. */
const DAY = new Date(2026, 5, 1);
const HOUR = 3_600_000;
const PRICES = { hp: 0.25, hc: 0.16 };
const TARIFF = {
  schedules: [
    {
      days: [0, 1, 2, 3, 4, 5, 6],
      slots: [
        { start: "06:00", end: "22:00", tariff: "hp" },
        { start: "22:00", end: "06:00", tariff: "hc" },
      ],
    },
  ],
  prices: PRICES,
} as TariffConfig;
const priceAt = (h: number) => (h % 24 >= 6 && h % 24 < 22 ? PRICES.hp : PRICES.hc);
const BIG = { capacityWh: 14_400, soc: 0.2 };

const sim = (o: Omit<HomeEnergySimOptions, "advance"> = {}) =>
  new HomeEnergySim({
    advance: (ms) => vi.advanceTimersByTime(ms),
    solarW: clearDay(5000),
    baseW: (h) => 280 + (h % 24 > 18.5 && h % 24 < 22 ? 900 : 0),
    tariff: TARIFF,
    ...o,
  });

/** The start of the local window a stamp falls in. */
function windowStart(atS: number, every: string): string {
  const d = new Date(atS * 1000);
  if (every === "5m") d.setMinutes(d.getMinutes() - (d.getMinutes() % 5), 0, 0);
  else d.setMinutes(0, 0, 0);
  if (every === "1d" || every === "1mo") d.setHours(0);
  if (every === "1mo") d.setDate(1);
  return d.toISOString();
}

/** Answers `aggregateWindow(fn: sum)` over the stored points, by series. */
function queryStored(house: HomeEnergySim, flux: string) {
  const all = (re: RegExp) => [...flux.matchAll(re)].map((m) => m[1]!);
  const [aliases, ids] = [all(/r\.alias == "([^"]+)"/g), all(/r\.equipmentId == "([^"]+)"/g)];
  const every = all(/every: (\w+)/g)[0]!;
  const [start, stop] = [all(/start: ([^,]+),/g)[0]!, all(/stop: ([^)]+)\)/g)[0]!].map((d) =>
    Date.parse(d),
  );
  const rows = new Map<string, Record<string, string | number>>();
  for (const equipmentId of new Set(house.points.map((p) => p.equipmentId))) {
    if (ids.length > 0 && !ids.includes(equipmentId)) continue;
    for (const alias of aliases) {
      for (const [at, value] of house.series(equipmentId, alias)) {
        if (at * 1000 < start! || at * 1000 >= stop!) continue;
        const _time = windowStart(at, every);
        const key = `${equipmentId}|${alias}|${_time}`;
        const row = rows.get(key) ?? { _time, _value: 0, alias, equipmentId };
        row._value = (row._value as number) + value;
        rows.set(key, row);
      }
    }
  }
  return [...rows.values()];
}

describe("the bill of a simulated house, through the routes", () => {
  let app: FastifyInstance | null = null;
  let fluxLog: string[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(DAY);
    fluxLog = [];
  });
  afterEach(async () => {
    vi.useRealTimers();
    await app?.close();
    app = null;
  });

  async function read(house: HomeEnergySim, period = "day", date = "2026-06-01") {
    vi.useRealTimers();
    const versions = new TariffVersionStore(createMigratedTestDb(), logger);
    versions.seedFromSetting(TARIFF);
    app = Fastify();
    registerEnergyRoutes(app, {
      equipmentManager: house.equipmentManager,
      influxClient: {
        getConfig: () => ({ bucket: "sowel", org: "sowel" }),
        getClient: () => ({
          getQueryApi: () => ({
            iterateRows: async function* (flux: string) {
              fluxLog.push(flux);
              for (const row of queryStored(house, flux)) {
                yield { values: row, tableMeta: { toObject: () => row } };
              }
            },
          }),
        }),
      } as never,
      settingsManager: { get: (k: string) => house.settings.get(k) } as never,
      tariffClassifier: { getConfig: () => TARIFF } as never,
      tariffVersions: versions,
      priceFileSync: null,
      capacityArbiter: null,
      arbiterMetricsStore: null as never,
      arbiterGain: null,
      pvForecaster: null as never,
      logger,
    });
    const get = async <T>(what: string) => {
      const res = await app!.inject({
        url: `/api/v1/energy/${what}?period=${period}&date=${date}`,
      });
      expect(res.statusCode).toBe(200);
      return res.json() as T;
    };
    return {
      history: await get<EnergyHistoryResponse>("history"),
      bilan: await get<EnergyBilanResponse>("bilan"),
    };
  }

  /**
   * Sums over the true minutes, with the hour each one started at. The value of
   * what the house used is as its meters read it: the sun's is 2 % high, the
   * battery's 3 % low. What was bought is the grid meter's, exact.
   */
  function real(house: HomeEnergySim, from = 0, to = 24 * 31) {
    const out = { bought: 0, bill: 0, value: 0, saved: 0 };
    for (const [m, f] of house.truth) {
      const h = (m * 1000 - DAY.getTime()) / HOUR;
      if (h < from || h >= to) continue;
      const bought = Math.max(0, f.imported - f.exported);
      out.bought += bought;
      out.bill += (bought / 1000) * priceAt(h);
      const used = f.imported - f.exported + 1.02 * f.solar - 0.97 * (f.charged - f.discharged);
      out.value += (used / 1000) * priceAt(h);
      out.saved += ((f.batteryToHouse - f.gridToBattery) / 1000) * priceAt(h);
    }
    return out;
  }
  const near = (actual: number, expected: number, pct: number, slack = 0.005) =>
    expect(Math.abs(actual - expected), `${actual} for ${expected}`).toBeLessThanOrEqual(
      (Math.abs(expected) * pct) / 100 + slack,
    );

  const SCENARIOS: Record<string, () => HomeEnergySim> = {
    "a discharge in peak hours": () => sim({ battery: BIG }).runUntil(24),
    "a night charge": () =>
      sim({
        solarW: clearDay(1500),
        battery: { ...BIG, gridCharge: { fromH: 1, toH: 4, watts: 2300 } },
      }).runUntil(24),
    "the day the battery is declared, at midday": () => {
      const house = sim().runUntil(12.4);
      house.addBattery(BIG);
      return house.runUntil(24);
    },
    "a battery deleted, then replaced": () => {
      const house = sim({ battery: BIG }).runUntil(14.5);
      house.removeBattery();
      house.runUntil(18);
      house.addBattery({ ...BIG, id: "battery-2", soc: 0.8 });
      return house.runUntil(24);
    },
  };

  it.each(Object.entries(SCENARIOS))("%s", async (_name, run) => {
    const house = run();
    house.stop();
    const truth = real(house);
    const { history, bilan } = await read(house);

    near(history.totals.total_hp + history.totals.total_hc, truth.bought, 1, 5);
    near(history.totals.cost_total, truth.bill, 1);
    expect(bilan.bill.total).toBe(history.totals.cost_total);
    near(bilan.bill.total + bilan.avoided + bilan.batteryAvoided!, truth.value, 0.5);
    near(bilan.batteryAvoided!, truth.saved, 5, 0.05);

    const { totals } = history;
    const flows = house.truthTotal();
    near(totals.total_battery_charged!, flows.charged, 4, 5);
    near(totals.total_battery_to_house!, flows.batteryToHouse, 5, 5);
    // Tens of Wh a day are the battery hovering around 0 W on the grid, less
    // than what the two meters disagree on.
    near(totals.total_battery_from_grid!, flows.gridToBattery, 5, 50);
    expect(bilan.batteryToHouseWh).toBe(Math.round(totals.total_battery_to_house!));
  });

  it("a month containing the declaration day", async () => {
    const house = sim().runUntil(36.4);
    house.addBattery(BIG);
    house.runUntil(72).stop();
    const { history } = await read(house, "month");
    const truth = real(house);
    near(history.totals.total_hp + history.totals.total_hc, truth.bought, 1, 5);
    // What was bought before the battery keeps today's approximation: a daily
    // point shares it between peak and off-peak in proportion to the
    // consumption. At worst every kWh of it is at the wrong one of the two.
    const before = real(house, 0, 36.4).bought / 1000;
    near(history.totals.cost_total, truth.bill, 1, before * (PRICES.hp - PRICES.hc));

    // Each point only carries what was measured for it.
    const days = history.points.map((p) => p.battery_to_house !== undefined);
    expect(days.slice(0, 3)).toEqual([false, true, true]);
    // The day with a battery all along has no such error.
    near(
      history.points[2]!.cost_grid_hp! + history.points[2]!.cost_grid_hc!,
      real(house, 48, 72).bill,
      1,
    );
  });

  it("without a battery: no new field, no more query", async () => {
    const house = sim().runUntil(24);
    house.stop();
    const { history, bilan } = await read(house);
    expect(JSON.stringify({ history, bilan })).not.toMatch(/batter|"grid_|cost_grid/i);
    near(history.totals.cost_total, real(house).bill, 1);
    expect(fluxLog.filter((f) => f.includes('"charged"'))).toEqual([]);
  });

  it("bills an hour that charged the battery while the house read 0", async () => {
    const house = sim();
    const at = DAY.getTime() / 1000 + 3 * 3600;
    const stored = { energy_hc: 0, grid_hc: 900, battery_from_grid: 900 };
    for (const [alias, value] of Object.entries(stored)) {
      house.points.push({ equipmentId: "grid", alias, value, at });
    }
    const { history, bilan } = await read(house);
    expect(history.totals).toMatchObject({ total_hc: 900, cost_total: 0.144 });
    expect(bilan).toMatchObject({ batteryAvoided: -0.144, energy: { consumedWh: 0 } });
  });

  it("leaves out a series named charged on an equipment that is not a battery", async () => {
    const house = sim({ battery: BIG }).runUntil(24);
    house.stop();
    const { totals } = (await read(house)).history;
    await app!.close();
    house.points.push({
      equipmentId: "solar",
      alias: "charged",
      value: 9999,
      at: DAY.getTime() / 1000,
    });
    expect((await read(house)).history.totals.total_battery_charged).toBe(
      totals.total_battery_charged,
    );
  });
});
