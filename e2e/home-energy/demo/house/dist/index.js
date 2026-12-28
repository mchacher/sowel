/**
 * The house of the home battery demo, living in real time.
 *
 * Every second: the sun and the household from the weather chosen on the
 * control page, the loads from Sowel's orders, the battery that holds the grid
 * at zero, then the readings, as real devices would publish them.
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ID = "demo-house";
const CAPACITY_WH = 10_000;
const MAX_CHARGE_W = 2400;
const MAX_DISCHARGE_W = 2400;
const RESERVE = 10;

/** Sun and household (W), and what the battery is told to take from the grid. */
const SKIES = {
  sun: { sunW: 5600, baseW: 420 },
  clouds: { sunW: 900, baseW: 420 },
  evening: { sunW: 0, baseW: 1250 },
  night: { sunW: 0, baseW: 280, gridChargeW: 1500 },
};

const LOADS = {
  heater: { name: "Chauffe-eau", watts: 2000 },
  pump: { name: "Pompe de piscine", watts: 700 },
  car: { name: "Borne de recharge", watts: 0 },
};

const reading = (key, category, type, unit) => ({ key, category, type, ...(unit ? { unit } : {}) });
const POWER = reading("power", "power", "number", "W");
const ENERGY = reading("energy", "energy", "number", "Wh");
const STATE = reading("state", "light_state", "boolean");
const SWITCH = { key: "state", category: "light_toggle", type: "boolean" };

const DEVICES = {
  grid: { name: "Compteur", data: [POWER, ENERGY], orders: [] },
  solar: { name: "Panneaux solaires", data: [POWER, ENERGY], orders: [] },
  battery: {
    name: "Batterie",
    data: [
      reading("battery_power", "battery_power", "number", "W"),
      reading("battery_level", "home_battery_level", "number", "%"),
    ],
    orders: [],
  },
  heater: { name: LOADS.heater.name, data: [STATE, POWER, ENERGY], orders: [SWITCH] },
  pump: { name: LOADS.pump.name, data: [STATE, POWER, ENERGY], orders: [SWITCH] },
  car: {
    name: LOADS.car.name,
    data: [
      STATE,
      POWER,
      ENERGY,
      { ...reading("vehicle", "ev_vehicle_state", "enum"), enumValues: ["disconnected", "connected", "charging"] },
      reading("charge_current", "ev_charge_current", "number", "A"),
    ],
    orders: [SWITCH, { key: "charge_current", category: "set_ev_charge_current", type: "number", min: 6, max: 16, step: 1, unit: "A" }],
  },
};

export function createPlugin({ logger, deviceManager, pluginDir }) {
  const withBattery = process.env.DEMO_BATTERY !== "false";
  const state = {
    sky: "sun",
    level: 55,
    batteryMode: "ok", // ok, silent, offline
    on: { heater: false, pump: false, car: false },
    amps: 6,
    plugged: true,
  };
  let sunW = SKIES.sun.sunW;
  let batteryW = 0;
  let carW = 0;
  let ticks = 0;
  let timer = null;
  let server = null;
  const wh = {};

  const devices = Object.entries(DEVICES).filter(([key]) => key !== "battery" || withBattery);
  const publish = (key, payload) => deviceManager.updateDeviceData(ID, key, payload);
  const noise = (w) => (Math.random() - 0.5) * 2 * w;

  function step() {
    ticks++;
    const sky = SKIES[state.sky];
    // Clouds pass in a few seconds, not at once.
    sunW += (sky.sunW - sunW) * 0.15;
    const sun = Math.max(0, sunW + (sunW > 50 ? noise(sunW * 0.01) : 0));
    const base = sky.baseW + noise(15);
    const carTarget = state.on.car && state.plugged ? state.amps * 230 : 0;
    carW += (carTarget - carW) * 0.3;
    if (carW < 20) carW = 0;
    const draws = {
      heater: state.on.heater ? LOADS.heater.watts : 0,
      pump: state.on.pump ? LOADS.pump.watts : 0,
      car: carW,
    };
    const house = base + draws.heater + draws.pump + draws.car;

    if (withBattery) {
      let target = sky.gridChargeW ?? sun - house;
      target = Math.max(-MAX_DISCHARGE_W, Math.min(MAX_CHARGE_W, target));
      if (target > 0 && state.level >= 100) target = 0;
      if (target < 0 && state.level <= RESERVE) target = 0;
      batteryW += (target - batteryW) * 0.5;
      // Ten times faster than a real one, so that the level is seen moving.
      state.level += ((batteryW / 3600) * 10 * 100) / CAPACITY_WH;
      state.level = Math.max(0, Math.min(100, state.level));
    }
    const grid = house + batteryW - sun;

    const meter = (key, watts) => {
      wh[key] = (wh[key] ?? 0) + watts / 3600;
    };
    meter("grid", grid);
    meter("solar", sun);
    for (const key of Object.keys(draws)) meter(key, draws[key]);
    if (ticks % 2 !== 0) return;
    const flush = (key) => {
      const value = wh[key];
      wh[key] = 0;
      return Math.round(value * 1000) / 1000;
    };
    publish("grid", { power: Math.round(grid), energy: flush("grid") });
    publish("solar", { power: Math.round(sun), energy: flush("solar") });
    for (const key of ["heater", "pump"]) {
      publish(key, { state: state.on[key], power: draws[key], energy: flush(key) });
    }
    publish("car", {
      state: state.on.car,
      power: Math.round(carW),
      energy: flush("car"),
      vehicle: !state.plugged ? "disconnected" : carW > 0 ? "charging" : "connected",
      charge_current: state.amps,
    });
    if (withBattery && state.batteryMode === "ok") {
      publish("battery", {
        battery_power: Math.round(batteryW),
        battery_level: Math.round(state.level),
      });
    }
  }

  function command(body) {
    if (body.sky in SKIES) state.sky = body.sky;
    if (typeof body.level === "number") state.level = Math.max(0, Math.min(100, body.level));
    if (typeof body.plugged === "boolean") state.plugged = body.plugged;
    if (["ok", "silent", "offline"].includes(body.batteryMode) && withBattery) {
      state.batteryMode = body.batteryMode;
      deviceManager.updateDeviceStatus(
        ID,
        "battery",
        body.batteryMode === "offline" ? "offline" : "online",
      );
    }
  }

  return {
    id: ID,
    name: "Maison de démonstration",
    description: "A simulated house, in real time",
    icon: "House",
    apiVersion: 2,
    getStatus: () => (timer ? "connected" : "disconnected"),
    isConfigured: () => true,
    getSettingsSchema: () => [],
    async start() {
      for (const [key, device] of devices) {
        deviceManager.upsertFromDiscovery(ID, key, {
          friendlyName: key,
          manufacturer: "Démo",
          model: device.name,
          data: device.data,
          orders: device.orders,
        });
        deviceManager.updateDeviceStatus(ID, key, "online");
      }
      timer = setInterval(() => {
        try {
          step();
        } catch (err) {
          logger.error({ err }, "Demo house step failed");
        }
      }, 1000);
      const port = Number(process.env.DEMO_PORT);
      if (!port) return;
      server = createServer((req, res) => {
        if (req.method === "POST") {
          let raw = "";
          req.on("data", (d) => (raw += d));
          req.on("end", () => {
            try {
              command(JSON.parse(raw));
              res.writeHead(204).end();
            } catch {
              res.writeHead(400).end();
            }
          });
          return;
        }
        if (req.url === "/state") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ...state, level: Math.round(state.level), withBattery }));
          return;
        }
        const page = readFileSync(join(pluginDir, "page.html"), "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(page.replaceAll("{{SOWEL}}", process.env.DEMO_SOWEL ?? "").replaceAll("{{OTHER}}", process.env.DEMO_OTHER ?? ""));
      });
      server.listen(port, "127.0.0.1");
    },
    async stop() {
      clearInterval(timer);
      timer = null;
      server?.close();
    },
    async executeOrder(device, key, value) {
      const load = device.sourceDeviceId;
      if (!(load in LOADS)) return;
      if (key === "state") state.on[load] = value === true || value === "ON";
      if (key === "charge_current") state.amps = Math.max(6, Math.min(16, Number(value)));
    },
  };
}
