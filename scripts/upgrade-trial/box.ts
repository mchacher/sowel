/**
 * A Solite box of the old version's time, attached to the house: the one the
 * annex tests recorded, and a pool beside it, with the names its firmware uses.
 */
import { join } from "node:path";
import type * as FakeBoxModule from "../../src/annexes/test/fake-box.js";

const AT = "2026-12-03T00:05:00.000Z";
type Point = { key: string; type: string; category: string; value?: unknown; unit?: string };

export async function soliteBox(old: string): Promise<FakeBoxModule.FakeBox> {
  const { FakeBox, recordedAnnex, RECORDED_IDS } = (await import(
    join(old, "src/annexes/test/fake-box.ts")
  )) as typeof FakeBoxModule;
  const box = new FakeBox({ name: "solite" });
  const snapshot = recordedAnnex();

  let ids = 0;
  const id = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;
  const add = (
    name: string,
    type: string,
    data: Point[],
    orders: Point[],
    derived: Point[] = [],
  ) => {
    const equipmentId = id();
    const deviceId = id();
    const deviceName = `${name} module`;
    const dataRows = data.map((d) => ({ ...d, id: id(), deviceId, lastUpdated: AT }));
    const orderRows = orders.map((o) => ({ ...o, id: id(), deviceId }));
    snapshot.devices.push({
      id: deviceId,
      integrationId: "solite",
      sourceDeviceId: deviceName,
      name: deviceName,
      zoneId: null,
      source: "solite",
      status: "online",
      powerSource: "mains",
      lastSeen: AT,
      createdAt: AT,
      updatedAt: AT,
      data: dataRows,
      orders: orderRows,
    });
    const bound = { equipmentId, deviceId, deviceName };
    snapshot.equipments.push({
      id: equipmentId,
      name,
      type,
      zoneId: RECORDED_IDS.garage,
      enabled: true,
      createdAt: AT,
      updatedAt: AT,
      status: "online",
      dataBindings: [
        ...derived.map((d) => ({
          ...d,
          equipmentId,
          id: `virtual:${d.key}:${equipmentId}`,
          deviceDataId: "",
          alias: d.key,
          deviceId: "",
          deviceName: "",
          lastUpdated: AT,
          lastChanged: AT,
          stale: false,
        })),
        ...dataRows.map((d) => ({
          ...d,
          ...bound,
          id: id(),
          deviceDataId: d.id,
          alias: d.key,
          lastChanged: AT,
          stale: false,
        })),
      ],
      orderBindings: orderRows.map((o) => ({
        ...o,
        ...bound,
        id: id(),
        deviceOrderId: o.id,
        alias: o.key,
      })),
    });
  };
  add(
    "Pool heat pump of the annex",
    "pool_heat_pump",
    [
      {
        key: "water_temperature",
        type: "number",
        category: "pool_water_temperature",
        unit: "°C",
        value: 26,
      },
      {
        key: "setpoint",
        type: "number",
        category: "pool_temperature_setpoint",
        unit: "°C",
        value: 28,
      },
      { key: "mode", type: "enum", category: "appliance_state", value: "SMART" },
    ],
    [{ key: "setpoint", type: "number", category: "set_pool_temperature_setpoint", unit: "°C" }],
  );
  add(
    "Pool cover of the annex",
    "pool_cover",
    [{ key: "position", type: "number", category: "shutter_position", unit: "%", value: 100 }],
    [
      { key: "move", type: "enum", category: "pool_cover_move" },
      { key: "position", type: "number", category: "pool_cover_position", unit: "%" },
    ],
    [{ key: "cover_state", type: "enum", category: "cover_state", value: "OPEN" }],
  );

  box.snapshot = snapshot;
  await box.start();
  return box;
}
