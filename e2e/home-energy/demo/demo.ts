/**
 * The home battery demo (spec 258): `npm run demo:battery`.
 *
 * Two real Sowel servers on this machine, the same house with and without a
 * battery: three weeks of history, then a simulated life in real time, driven
 * from a control page. Everything is thrown away on Ctrl+C.
 */
import { mock } from "node:test";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import type { TariffConfig } from "../../../src/shared/types.js";
import {
  BATTERY,
  GRID,
  HomeEnergySim,
  SOLAR,
  clearDay,
  clouds,
} from "../../../src/test-helpers/home-energy-sim.js";
import { midnight, writeEnergyHistory, type SeedPoint } from "../history.js";
import { startStack, type Stack } from "../stack.js";

const DAYS = 21;
const BATTERY_DAYS = 14;
const PORT = Number(process.env.DEMO_FIRST_PORT ?? 8258);
const HERE = import.meta.dirname;
const UI = resolve(process.env.DEMO_UI ?? join(HERE, "../../../.demo-ui"));
const USER = {
  username: "demo",
  password: "Demo-battery-1",
  displayName: "Démo",
  language: "fr" as const,
};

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
  prices: { hp: 0.25, hc: 0.16 },
} as TariffConfig;

const HEATER = { id: "heater", type: "water_heater" as const, watts: 2000, needWh: 0 };
const PUMP = { id: "pump", type: "pool_pump" as const, watts: 700 };
const CAR_NAME = "Borne de recharge";
const CAR = { id: "car", type: "ev_charger" as const, watts: 3000 };

/** By day: the car charges at midday on the sun, then some evenings on what is left. */
const carDraws = (h: number) => {
  const [day, h24] = [Math.floor(h / 24), h % 24];
  if (day % 3 === 0 && h24 >= 11 && h24 < 16) return 2300;
  return day % 5 === 2 && h24 >= 20 && h24 < 23.5 ? 1800 : 0;
};
const isPeak = (atS: number) => {
  const h = new Date(atS * 1000).getHours();
  return h >= 6 && h < 22;
};
const localDay = (atS: number) => {
  const d = new Date(atS * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** A past charge of the car, and what the arbiter gave a load on one day. */
interface Charge {
  from: number;
  to: number;
  wh: number;
  gridHp: number;
  gridHc: number;
  battery: number;
}
interface Gain {
  id: string;
  day: string;
  hp: number;
  hc: number;
}
interface Past {
  points: SeedPoint[];
  curve: SeedPoint[];
  charges: Charge[];
  gains: Gain[];
}

/** Three weeks of the house on a mocked clock, up to now. */
function pastOf(withBattery: boolean): Past {
  const start = midnight(DAYS);
  const end = Date.now();
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: start });
  try {
    const sun = [4800, 3200, 1500, 4500, 1100, 5200, 2900];
    const curves = sun.map((w, i) =>
      i % 3 === 1 ? clouds(clearDay(w), 13, 15) : clearDay(w, 7.5, 19),
    );
    const day = (h: number) => Math.floor(h / 24);
    const house = new HomeEnergySim({
      advance: (ms) => mock.timers.tick(ms),
      stepS: 10,
      tariff: TARIFF,
      solarW: (h) => curves[day(h) % curves.length]!(h % 24),
      baseW: (h) => {
        const h24 = h % 24;
        return 300 + (h24 > 18.5 && h24 < 22.5 ? 1100 : 0) + (h24 > 7 && h24 < 8.5 ? 600 : 0);
      },
      loads: [
        { ...HEATER, needWh: undefined, wants: (h) => h % 24 > 9 && h % 24 < 15 },
        { ...PUMP, wants: (h) => h % 24 > 10 && h % 24 < 18 },
      ],
      cars: { [CAR.id]: carDraws },
      meters: { grid: { cadenceS: 10 }, solar: { cadenceS: 10 }, battery: { cadenceS: 10 } },
    });
    const curve: SeedPoint[] = [];
    const curveFrom = (DAYS - 6) * 24;
    let nextCurve = 0;
    const sample = (h: number) => {
      if (h < curveFrom || h < nextCurve) return;
      nextCurve = h + 1 / 12;
      const at = Math.floor(Date.now() / 1000);
      curve.push({ equipmentId: BATTERY, alias: "battery_power", value: house.batteryW, at });
      curve.push({ equipmentId: BATTERY, alias: "battery_level", value: house.levelPct, at });
    };
    const nowH = Math.floor((end - start.getTime()) / 60_000) / 60;
    if (withBattery) {
      house.runUntil((DAYS - BATTERY_DAYS) * 24 + 12);
      const gridCharge = { fromH: 0, toH: 0, watts: 1500 };
      house.addBattery({ capacityWh: 10_000, soc: 0.3, gridCharge });
      house.runUntil(nowH, (h) => {
        // Two hours of off-peak charge after a grey day.
        if (day(h) % 7 === 3) {
          gridCharge.fromH = day(h) * 24 + 2;
          gridCharge.toH = gridCharge.fromH + 2;
        }
        sample(h);
      });
    } else {
      house.runUntil(nowH);
    }
    house.stop();
    const points = [...house.points].filter((p) => p.equipmentId !== CAR.id);
    const gains = new Map<string, Gain>();
    for (const load of [HEATER, PUMP]) {
      for (const run of house.runs(load.id)) {
        const to = (run.toH ?? nowH) * 3600;
        for (let s = Math.floor(run.fromH * 60) * 60; s < to; s += 60) {
          const at = start.getTime() / 1000 + s;
          const wh = load.watts / 60;
          points.push({ equipmentId: load.id, alias: "energy", value: wh, at });
          const f = house.truth.get(at);
          const sun = f && f.house > 0 ? wh * Math.min(1, f.solarToHouse / f.house) : 0;
          const key = `${load.id}|${localDay(at)}`;
          const gain = gains.get(key) ?? { id: load.id, day: localDay(at), hp: 0, hc: 0 };
          gain[isPeak(at) ? "hp" : "hc"] += sun;
          gains.set(key, gain);
        }
      }
    }
    const charges: Charge[] = [];
    for (const [at, f] of [...house.truth].sort(([a], [b]) => a - b)) {
      const wh = f.carFromGrid + f.carFromBattery + f.carFromSun;
      if (wh <= 0) continue;
      points.push({ equipmentId: CAR.id, alias: "energy", value: wh, at });
      let charge = charges.at(-1);
      if (!charge || at - charge.to > 60) {
        charge = { from: at, to: at, wh: 0, gridHp: 0, gridHc: 0, battery: 0 };
        charges.push(charge);
      }
      charge.to = at + 60;
      charge.wh += wh;
      charge[isPeak(at) ? "gridHp" : "gridHc"] += f.carFromGrid;
      charge.battery += f.carFromBattery;
    }
    return { points, curve, charges, gains: [...gains.values()] };
  } finally {
    mock.timers.reset();
  }
}

/** The past the server keeps in SQLite, written as it would have left it. */
function writeSqlitePast(path: string, ids: Record<string, string>, past: Past): void {
  const db = new Database(path);
  const iso = (s: number) => new Date(s * 1000).toISOString();
  const [hp, hc] = [TARIFF.prices.hp / 1000, TARIFF.prices.hc / 1000];
  const session = db.prepare(
    `INSERT INTO ev_charge_sessions
       (id, charger_id, charger_name, started_at, ended_at, energy_wh, est_car_wh, est_grid_hp_wh,
        est_grid_hc_wh, battery_wh, est_cost_hp_eur, est_cost_hc_eur, attribution, attribution_source,
        updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'other', 'manual', ?)`,
  );
  const gain = db.prepare(
    `INSERT INTO arbiter_daily_gain
       (day, equipment_id, solar_wh, solar_hp_wh, solar_hc_wh, avoided_eur) VALUES (?, ?, ?, ?, ?, 0)`,
  );
  db.transaction(() => {
    // A charge that still runs belongs to the live house, not to the past.
    for (const c of past.charges.filter((c) => c.to < Date.now() / 1000 - 600)) {
      session.run(
        ...[randomUUID(), ids[CAR.id], CAR_NAME, iso(c.from), iso(c.to), c.wh, c.wh],
        ...[c.gridHp, c.gridHc, c.battery, c.gridHp * hp, c.gridHc * hc, iso(c.to)],
      );
    }
    for (const g of past.gains.filter((g) => g.day < localDay(Date.now() / 1000))) {
      gain.run(g.day, ids[g.id], g.hp + g.hc, g.hp, g.hc);
    }
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(
      "energy.arbiterGain.since",
      localDay(midnight(DAYS).getTime() / 1000),
    );
  })();
  db.close();
}

/** What the hourly task would have left of the battery's curve. */
function hourlyCurve(
  curve: SeedPoint[],
  ids: Record<string, string>,
  category: Record<string, string>,
  zoneId: string,
): string[] {
  const hours = new Map<string, number[]>();
  const now = Math.floor(Date.now() / 3_600_000) * 3600;
  for (const p of curve) {
    const hour = Math.floor(p.at / 3600) * 3600;
    // The current hour belongs to the real task.
    if (hour >= now) continue;
    const key = `${p.equipmentId}|${p.alias}|${hour + 3600}`;
    hours.set(key, [...(hours.get(key) ?? []), p.value]);
  }
  return [...hours].map(([key, v]) => {
    const [equipmentId, alias, at] = key.split("|") as [string, string, string];
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    return `equipment_data,equipmentId=${ids[equipmentId]},alias=${alias},category=${category[alias]},zoneId=${zoneId},type=number mean=${mean},min=${Math.min(...v)},max=${Math.max(...v)} ${at}`;
  });
}

async function openHouse(withBattery: boolean, port: number, other: number): Promise<Stack> {
  const past = pastOf(withBattery);
  const { points, curve } = past;
  const stack = await startStack({
    ui: UI,
    apiPort: port,
    user: USER,
    packages: [join(HERE, "house"), join(HERE, "on-surplus")],
    env: {
      DEMO_BATTERY: String(withBattery),
      DEMO_SOWEL: `http://localhost:${port}`,
      DEMO_OTHER: `http://localhost:${other}`,
      ...(withBattery ? { DEMO_PORT: String(PORT + 2) } : { DEMO_PORT: String(PORT + 3) }),
    },
  });
  try {
    await stack.api("PUT", "/settings/energy/tariff", TARIFF);
    const zones = await stack.api<{ id: string; children?: { id: string }[] }[]>("GET", "/zones");
    const parentId = zones[0]?.id;
    const zone = await stack.api<{ id: string }>("POST", "/zones", {
      name: "Maison",
      ...(parentId ? { parentId } : {}),
    });
    const devices = await stack.api<{ id: string; sourceDeviceId: string }[]>("GET", "/devices");
    const ids: Record<string, string> = {};
    const add = async (key: string, device: string, name: string, type: string) => {
      const found = devices.find((d) => d.sourceDeviceId === device);
      if (!found) throw new Error(`Device ${device} never arrived`);
      const created = await stack.api<{ id: string }>("POST", "/equipments", {
        name,
        type,
        zoneId: zone.id,
        deviceIds: [found.id],
      });
      ids[key] = created.id;
    };
    await add(GRID, "grid", "Compteur Linky", "main_energy_meter");
    await add(SOLAR, "solar", "Panneaux solaires", "energy_production_meter");
    if (withBattery) await add(BATTERY, "battery", "Batterie", "home_battery");
    await add(HEATER.id, "heater", "Chauffe-eau", HEATER.type);
    await add(PUMP.id, "pump", "Pompe de piscine", PUMP.type);
    await add(CAR.id, "car", CAR_NAME, CAR.type);

    const profile = (nominalPowerW: number) => ({
      class: "deferrable",
      nominalPowerW,
      minOnS: 10,
      minOffS: 10,
    });
    await stack.api("PUT", `/equipments/${ids.heater}`, { energyProfile: profile(HEATER.watts) });
    await stack.api("PUT", `/equipments/${ids.pump}`, { energyProfile: profile(PUMP.watts) });
    await stack.api("PUT", `/equipments/${ids.car}`, { energyProfile: profile(3680) });
    // Short delays: nobody waits ten minutes in front of a demo.
    const order = [ids.heater, ids.pump, ...(withBattery ? [ids[BATTERY]] : []), ids.car];
    // Where it is noon right now, so that the demo's sun shines at any hour.
    const noonLongitude = Math.max(-180, Math.min(180, (12 - new Date().getUTCHours()) * 15));
    await stack.api("PUT", "/settings", {
      "home.name": withBattery ? "Maison avec batterie" : "Maison sans batterie",
      "home.latitude": "20",
      "home.longitude": String(noonLongitude),
      "energy.arbiter.enabled": "true",
      "energy.arbiter.priority": JSON.stringify(order),
      "energy.arbiter.engageHoldS": "15",
      "energy.arbiter.releaseHoldS": "20",
      "energy.arbiter.smoothingS": "8",
      "energy.arbiter.modulationRaiseHoldS": "10",
      "energy.arbiter.modulationSettleS": "10",
    });
    await writeEnergyHistory(stack, points, ids, zone.id, DAYS);
    const category: Record<string, string> = {
      battery_power: "battery_power",
      battery_level: "home_battery_level",
    };
    await stack.write(
      "sowel",
      curve.map(
        (p) =>
          `equipment_data,equipmentId=${ids[p.equipmentId]},alias=${p.alias},category=${category[p.alias]},zoneId=${zone.id},type=number value_number=${p.value} ${p.at}`,
      ),
    );
    await stack.write("sowel-hourly", hourlyCurve(curve, ids, category, zone.id));
    writeSqlitePast(stack.database, ids, past);
    for (const key of [BATTERY, SOLAR, GRID, HEATER.id, CAR.id]) {
      if (ids[key])
        await stack.api("POST", "/dashboard/widgets", { type: "equipment", equipmentId: ids[key] });
    }
    for (const load of [HEATER, PUMP, CAR]) {
      await stack.api("POST", "/recipe-instances", {
        recipeId: "demo-on-surplus",
        params: { equipment: ids[load.id], watts: load.watts },
      });
    }
    return stack;
  } catch (err) {
    process.stderr.write(stack.log().slice(-3000));
    await stack.stop();
    throw err;
  }
}

if (!existsSync(join(UI, "index.html"))) throw new Error(`Build the UI first (missing: ${UI})`);
const say = (line: string) => process.stdout.write(`${line}\n`);
say("Preparing the two houses, about a minute...");
const stacks: Stack[] = [];
let closing = false;
const close = async (code: number) => {
  if (closing) return;
  closing = true;
  say("Cleaning up...");
  await Promise.all(stacks.map((s) => s.stop()));
  process.exit(code);
};
process.on("SIGINT", () => void close(0));
process.on("SIGTERM", () => void close(0));
try {
  stacks.push(await openHouse(true, PORT, PORT + 1));
  stacks.push(await openHouse(false, PORT + 1, PORT));
  say("");
  say(`  Control page      http://localhost:${PORT + 2}`);
  say(`  With a battery    http://localhost:${PORT}`);
  say(`  Without           http://localhost:${PORT + 1}`);
  say(`  User ${USER.username}, password ${USER.password}`);
  say("");
  say("Ctrl+C to stop and delete everything.");
} catch (err) {
  process.stderr.write(`${String(err)}\n`);
  await close(1);
}
