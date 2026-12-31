/** #1750: an installation whose energy days were cut in UTC, then updated. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { startStack, stopAllStacks, type Stack } from "./stack.js";

let stack: Stack;
const machine = process.env.TZ;
beforeAll(async () => {
  process.env.TZ = "Europe/Paris";
  stack = await startStack({ env: { TZ: "Europe/Paris" } });
});
afterAll(async () => {
  if (machine === undefined) delete process.env.TZ;
  else process.env.TZ = machine;
  await stopAllStacks();
});

const HOUR = 3_600_000;
const midnight = (daysAgo: number) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysAgo);
};
const dateOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The task as Sowel wrote it up to v1.113.0. */
const OLD_BODY = `from(bucket: "sowel-energy-hourly")
  |> range(start: RANGE)
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.category == "energy")
  |> aggregateWindow(every: 1d, fn: sum, createEmpty: false, timeSrc: "_start")
  |> to(bucket: "sowel-energy-daily", org: "sowel")`;

interface Task {
  id: string;
  every: string;
  flux: string;
}

it("puts the past on local days at the first start, once", async () => {
  const zone = await stack.api<{ id: string }>("POST", "/zones", { name: "House" });
  const grid = await stack.api<{ id: string }>("POST", "/equipments", {
    name: "Grid",
    type: "main_energy_meter",
    zoneId: zone.id,
  });

  // 70 days, a different value each hour, and a big load in the first hour of
  // each day: the one the UTC cut puts on the day before.
  const DAYS = 70;
  const expected = new Map<number, number>();
  const lines: string[] = [];
  for (let t = midnight(DAYS).getTime(), n = 0; t < midnight(0).getTime(); t += HOUR, n++) {
    const d = new Date(t);
    const wh = 100 + (n % 37) + (d.getHours() === 0 ? 1000 + d.getDate() : 0);
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    expected.set(day, (expected.get(day) ?? 0) + wh);
    lines.push(
      `equipment_data,equipmentId=${grid.id},alias=energy_hc,category=energy,zoneId=${zone.id},type=number value_number=${wh} ${t / 1000}`,
    );
  }
  await stack.write("sowel-energy-hourly", lines);

  const task = async () => {
    const r = await stack.influx("/api/v2/tasks?name=sowel-energy-sum-daily");
    return ((await r.json()) as { tasks: Task[] }).tasks[0]!;
  };
  const old = `option task = {name: "sowel-energy-sum-daily", every: 1d}\n\n${OLD_BODY.replace("RANGE", "-2d")}`;
  const patched = await stack.influx(`/api/v2/tasks/${(await task()).id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ flux: old }),
  });
  expect(patched.ok).toBe(true);
  await stack.flux(OLD_BODY.replace("RANGE", `-${DAYS + 2}d`));

  /** Each past day as the Month view shows it. */
  const monthView = async () => {
    const shown = new Map<number, number>();
    const months = new Set([...expected.keys()].map((t) => dateOf(new Date(t)).slice(0, 7)));
    for (const month of months) {
      const { points } = await stack.api<{ points: { time: string; hp: number; hc: number }[] }>(
        "GET",
        `/energy/history?period=month&date=${month}-01`,
      );
      for (const p of points) {
        const t = Date.parse(p.time);
        if (expected.has(t)) shown.set(t, Math.round(p.hp + p.hc));
      }
    }
    return shown;
  };

  expect(await monthView()).not.toEqual(expected);

  await stack.restart();
  await expect.poll(monthView, { timeout: 20_000, interval: 500 }).toEqual(expected);
  const updated = await task();
  expect(updated.every).toBe("1h");
  expect(updated.flux).toContain('timezone.location(name: "Europe/Paris")');

  // The corrected task, run by InfluxDB itself, agrees with what is there.
  const run = (await (
    await stack.influx(`/api/v2/tasks/${updated.id}/runs`, { method: "POST" })
  ).json()) as { id: string };
  await expect
    .poll(
      async () =>
        (
          (await (await stack.influx(`/api/v2/tasks/${updated.id}/runs/${run.id}`)).json()) as {
            status: string;
          }
        ).status,
      { timeout: 20_000, interval: 500 },
    )
    .toBe("success");
  expect(await monthView()).toEqual(expected);

  // A second start has nothing left to do.
  await stack.restart();
  await new Promise((r) => setTimeout(r, 3000));
  expect(await monthView()).toEqual(expected);
}, 90_000);
