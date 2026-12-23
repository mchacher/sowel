import { describe, expect, it } from "vitest";
import type { RecipeInstance, ZoneWithChildren } from "../types";
import { recipeUsage, shortRooms } from "./recipe-house";
import { flattenZonesWithPath } from "./zone-path";

const zone = (id: string, children: ZoneWithChildren[] = []) =>
  ({ id, name: id, children }) as unknown as ZoneWithChildren;
const zones = flattenZonesWithPath([
  zone("house", [zone("cellar"), zone("hall"), zone("bath"), zone("attic")]),
]);
const inst = (id: string, zoneId: unknown, enabled = true, recipeId = "r"): RecipeInstance => ({
  id,
  recipeId,
  params: zoneId === undefined ? {} : { zone: zoneId },
  enabled,
  createdAt: "",
  state: {},
});
const names = (u: ReturnType<typeof recipeUsage>) => u.rooms.map((r) => r.id);

describe("recipeUsage", () => {
  it("counts the enabled instances and names their rooms, in tree order", () => {
    const u = recipeUsage(
      "r",
      [
        inst("1", "bath"),
        inst("2", "cellar"),
        inst("3", "hall", false),
        inst("4", "attic", true, "x"),
      ],
      zones,
    );
    expect(u.state).toBe("active");
    expect(u.active).toBe(2);
    expect(names(u)).toEqual(["cellar", "bath"]);
    expect(u.places.map((p) => p.instance.id)).toEqual(["2", "3", "1"]);
  });

  it("tells paused, unused and disabled apart", () => {
    const paused = recipeUsage("r", [inst("1", "hall", false), inst("2", "bath", false)], zones);
    expect([paused.state, paused.active, names(paused)]).toEqual(["paused", 0, ["hall", "bath"]]);
    expect(recipeUsage("r", [], zones).state).toBe("unused");
    expect(recipeUsage("r", [inst("1", "hall")], zones, false).state).toBe("disabled");
  });

  it("names a room once and keeps the instances that have none", () => {
    const u = recipeUsage(
      "r",
      [inst("1", "gone"), inst("2", undefined), inst("3", "hall"), inst("4", "hall")],
      zones,
    );
    expect(names(u)).toEqual(["hall"]);
    expect(u.active).toBe(4);
    expect(u.places.map((p) => [p.instance.id, p.missing])).toEqual([
      ["3", undefined],
      ["4", undefined],
      ["1", "deleted"],
      ["2", "none"],
    ]);
  });
});

describe("shortRooms", () => {
  it("names three rooms and counts the others", () => {
    expect(shortRooms([])).toEqual({ names: "", more: 0 });
    expect(shortRooms(zones.slice(1, 4))).toEqual({ names: "cellar, hall, bath", more: 0 });
    expect(shortRooms(zones.slice(1))).toEqual({ names: "cellar, hall, bath", more: 1 });
    expect(shortRooms([...zones.slice(1), ...zones.slice(0, 2)]).more).toBe(3);
  });
});
