import { describe, expect, it } from "vitest";
import { subtreeIds, zoneHistoryGroups } from "./zone-history-groups";
import type { EquipmentWithDetails, ZoneWithChildren } from "../../types";

const zone = (id: string, children: ZoneWithChildren[] = []): ZoneWithChildren =>
  ({ id, name: id, parentId: null, children }) as unknown as ZoneWithChildren;
const tree = [zone("maison", [zone("rdc", [zone("salon")]), zone("etage")]), zone("garage")];

const eq = (
  zoneId: string,
  type: string,
  bindings: { alias: string; category: string }[],
): EquipmentWithDetails =>
  ({
    id: `eq-${zoneId}-${type}`,
    zoneId,
    type,
    enabled: true,
    dataBindings: bindings.map((b) => ({ ...b, historize: 1 })),
    orderBindings: [],
  }) as unknown as EquipmentWithDetails;

describe("zoneHistoryGroups (spec 235)", () => {
  it("walks the subtree only", () => {
    expect([...subtreeIds(tree, "rdc")].sort()).toEqual(["rdc", "salon"]);
    expect([...subtreeIds(tree, "garage")]).toEqual(["garage"]);
  });

  it("opens presence on the root when a grandchild has a motion sensor", () => {
    const eqs = [eq("salon", "sensor", [{ alias: "occupancy", category: "motion" }])];
    expect(zoneHistoryGroups(eqs, tree, "maison").has("presence")).toBe(true);
    expect(zoneHistoryGroups(eqs, tree, "garage").has("presence")).toBe(false);
  });

  it("does not open power for the grid total alone", () => {
    const eqs = [eq("maison", "main_energy_meter", [{ alias: "power", category: "power" }])];
    expect(zoneHistoryGroups(eqs, tree, "maison").has("power")).toBe(false);
  });
});
