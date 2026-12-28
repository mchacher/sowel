/** Spec 258: the days the clock changes, cut by a real InfluxDB. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { startStack, stopAllStacks, type Stack } from "./stack.js";

let stack: Stack;
beforeAll(async () => {
  stack = await startStack({ env: { TZ: "Europe/Paris" } });
  await stack.api("PUT", "/settings/energy/tariff", {
    schedules: [
      { days: [0, 1, 2, 3, 4, 5, 6], slots: [{ start: "00:00", end: "00:00", tariff: "hp" }] },
    ],
    prices: { hp: 0.25, hc: 0.16 },
  });
});
afterAll(stopAllStacks);

it.each([
  // The first hour of the day in Paris, in UTC.
  ["2026-10-25", "2026-10-24T22:00:00Z", 25],
  ["2026-03-29", "2026-03-28T23:00:00Z", 23],
])("%s: one point an hour, each with its own figures", async (date, first, length) => {
  const zone = await stack.api<{ id: string }>("POST", "/zones", { name: date });
  const existing = await stack.api<{ id: string; type: string }[]>("GET", "/equipments");
  const grid =
    existing.find((e) => e.type === "main_energy_meter") ??
    (await stack.api<{ id: string }>("POST", "/equipments", {
      name: "Grid",
      type: "main_energy_meter",
      zoneId: zone.id,
    }));
  // Hour n used 100 + n Wh and charged the battery with 1000 + n from the grid.
  const lines = Array.from({ length }, (_, n) => {
    const at = Date.parse(first) / 1000 + n * 3600;
    const line = (alias: string, wh: number) =>
      `equipment_data,equipmentId=${grid.id},alias=${alias},category=energy,zoneId=${zone.id},type=number value_number=${wh} ${at}`;
    return [
      line("energy_hc", 100 + n),
      line("grid_hc", 1100 + 2 * n),
      line("battery_from_grid_hc", 1000 + n),
      // Stored with them, as the household writer does: read only as a full set.
      line("grid_hp", 0),
      line("battery_from_grid_hp", 0),
      line("battery_to_house_hp", 0),
      line("battery_to_house_hc", 0),
    ];
  }).flat();
  await stack.write("sowel-energy-hourly", lines);
  const history = async (period: string) =>
    (
      await stack.api<{ points: Record<string, number>[] }>(
        "GET",
        `/energy/history?period=${period}&date=${date}`,
      )
    ).points;
  const points = await history("day");
  const hours = Array.from({ length }, (_, n) => n);
  expect(points.map((p) => p.hc)).toEqual(hours.map((n) => 100 + n));
  expect(points.map((p) => p.battery_from_grid)).toEqual(hours.map((n) => 1000 + n));
  // Both are Sundays: the last day of their week holds all its hours.
  const week = await history("week");
  expect(week.map((p) => p.hc)).toEqual([
    ...Array.from({ length: 6 }, () => 0),
    hours.reduce((sum, n) => sum + 100 + n, 0),
  ]);
});
