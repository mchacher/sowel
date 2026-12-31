/** What the simulated house stored, written into a real InfluxDB as Sowel would have left it. */
import { buildEnergyDailySum, buildEnergySumHourlyFlux } from "../../src/core/influx-client.js";
import { houseTimezone } from "../../src/core/timezone.js";
import type { Stack } from "./stack.js";

export interface SeedPoint {
  equipmentId: string;
  alias: string;
  value: number;
  /** Epoch seconds. */
  at: number;
}

/** Midnight, `daysAgo` days ago, local time. */
export function midnight(daysAgo: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d;
}

/**
 * Raw points live 7 days: older ones are written hour by hour, as the hourly
 * task left them. Then the real downsampling scripts run over the whole period.
 */
export async function writeEnergyHistory(
  stack: Stack,
  points: SeedPoint[],
  ids: Record<string, string>,
  zoneId: string,
  days: number,
): Promise<void> {
  const rawFrom = midnight(5).getTime() / 1000;
  const line = (p: { equipmentId: string; alias: string }, value: number, at: number) =>
    `equipment_data,equipmentId=${ids[p.equipmentId]},alias=${p.alias},category=energy,zoneId=${zoneId},type=number value_number=${value} ${at}`;
  // The last write of a minute wins, as in InfluxDB.
  const last = new Map(points.map((p) => [`${p.equipmentId}|${p.alias}|${p.at}`, p]));
  const raw: string[] = [];
  const hourly = new Map<string, number>();
  for (const p of last.values()) {
    if (p.at >= rawFrom) raw.push(line(p, p.value, p.at));
    else {
      const key = `${p.equipmentId}|${p.alias}|${Math.floor(p.at / 3600) * 3600}`;
      hourly.set(key, (hourly.get(key) ?? 0) + p.value);
    }
  }
  await stack.write("sowel", raw);
  await stack.write(
    "sowel-energy-hourly",
    [...hourly].map(([key, v]) => {
      const [equipmentId, alias, at] = key.split("|") as [string, string, string];
      return line({ equipmentId, alias }, v, Number(at));
    }),
  );
  const once = (script: string, range: string) =>
    script.replace(/^option task = .*\n/, "").replace(/range\(start: -\w+\)/, range);
  await stack.flux(
    once(
      buildEnergySumHourlyFlux("sowel", "sowel-energy-hourly", "sowel"),
      `range(start: ${rawFrom})`,
    ),
  );
  await stack.flux(
    buildEnergyDailySum({
      energyHourly: "sowel-energy-hourly",
      energyDaily: "sowel-energy-daily",
      org: "sowel",
      tz: houseTimezone(),
      start: midnight(days + 2).toISOString(),
      stop: midnight(0).toISOString(),
    }),
  );
}
