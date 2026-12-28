import { Point } from "../core/influx-client.js";

/** The Wh of one energy series over the window that starts at `atS` (epoch seconds). */
export function energyPoint(
  equipment: { id: string; zoneId: string },
  alias: string,
  wh: number,
  atS: number,
): Point {
  return new Point("equipment_data")
    .tag("equipmentId", equipment.id)
    .tag("alias", alias)
    .tag("category", "energy")
    .tag("zoneId", equipment.zoneId)
    .tag("type", "number")
    .floatField("value_number", wh)
    .timestamp(atS);
}
