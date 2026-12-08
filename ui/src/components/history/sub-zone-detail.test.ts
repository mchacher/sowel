import { describe, expect, it } from "vitest";
import { subZoneDetail } from "./sub-zone-detail";
import type { ZoneHistorySeries, ZoneWithChildren } from "../../types";

const zone = (id: string, children: ZoneWithChildren[] = []): ZoneWithChildren =>
  ({ id, name: id.toUpperCase(), parentId: null, children }) as unknown as ZoneWithChildren;

const tree = [zone("maison", [zone("rdc", [zone("salon")]), zone("etage")]), zone("garage")];

const series = (zoneId: string): ZoneHistorySeries =>
  ({ equipmentId: "eq-1", equipmentName: "PIR", alias: "occupancy", zoneId }) as ZoneHistorySeries;

describe("subZoneDetail (spec 235)", () => {
  it("is undefined for a zone without children", () => {
    expect(subZoneDetail("salon", tree)).toBeUndefined();
    expect(subZoneDetail("garage", tree)).toBeUndefined();
  });

  it("maps a grandchild's series to the direct child", () => {
    const detailOf = subZoneDetail("maison", tree)!;
    expect(detailOf(series("salon"))).toEqual({
      id: "zone:rdc",
      name: "RDC",
      zoneId: "rdc",
      order: 0,
    });
    expect(detailOf(series("etage"))).toEqual({
      id: "zone:etage",
      name: "ETAGE",
      zoneId: "etage",
      order: 1,
    });
  });

  it("keeps the zone's own equipment on its own line", () => {
    const detailOf = subZoneDetail("maison", tree)!;
    expect(detailOf(series("maison"))).toEqual({ id: "eq:eq-1:occupancy", name: "PIR" });
  });
});
