import { describe, expect, it } from "vitest";
import type { RecipeInfo, RecipeInstance, RecipeSlotDef, ZoneWithChildren } from "../types";
import { recipeFitsZone, zonesForRecipe } from "./recipe-fit";

const zone = (id: string, children: ZoneWithChildren[] = [], over = {}) =>
  ({ id, name: id, children, ...over }) as unknown as ZoneWithChildren;
const slot = (over: Partial<RecipeSlotDef> = {}): RecipeSlotDef => ({
  id: "light",
  name: "Light",
  description: "",
  type: "equipment",
  required: true,
  constraints: { equipmentType: "light_onoff" },
  ...over,
});
const recipe = (...slots: RecipeSlotDef[]): RecipeInfo => ({
  id: "r",
  name: "R",
  description: "",
  slots,
});
const inst = (params: Record<string, unknown>): RecipeInstance => ({
  id: "i",
  recipeId: "r",
  params,
  enabled: true,
  createdAt: "",
  state: {},
});

const zoneTree = [
  zone("house", [
    zone("floor", [zone("kitchen"), zone("bath")]),
    zone("box", [], { annexId: "a" }),
  ]),
];
const lamp = { id: "lamp", type: "light_onoff", zoneId: "kitchen" };
const boxLamp = { id: "boxlamp", type: "light_onoff", zoneId: "box" };
const ctx = (over = {}) => ({ equipments: [lamp], instances: [], zoneTree, ...over });

describe("recipeFitsZone", () => {
  it("needs the required equipment in the zone itself", () => {
    const r = recipe(slot());
    expect(recipeFitsZone(r, "kitchen", ctx())).toBe(true);
    expect(recipeFitsZone(r, "bath", ctx())).toBe(false);
    expect(recipeFitsZone(r, "floor", ctx())).toBe(false);
    expect(recipeFitsZone(r, "kitchen", ctx({ equipments: [] }))).toBe(false);
  });

  it("follows crossZone, includeDescendants and a list of types", () => {
    const type = { equipmentType: ["dimmer", "light_onoff"] } as RecipeSlotDef["constraints"];
    const cross = recipe(slot({ constraints: { ...type, crossZone: true } }));
    const below = recipe(slot({ constraints: { ...type, includeDescendants: true } }));
    expect(recipeFitsZone(cross, "bath", ctx())).toBe(true);
    expect(recipeFitsZone(below, "floor", ctx())).toBe(true);
    expect(recipeFitsZone(below, "bath", ctx())).toBe(false);
  });

  it("does not offer a light the zone already gives to a recipe, unless the slot is a list", () => {
    const taken = ctx({ instances: [inst({ zone: "kitchen", lights: ["lamp"] })] });
    expect(recipeFitsZone(recipe(slot()), "kitchen", taken)).toBe(false);
    expect(recipeFitsZone(recipe(slot({ list: true })), "kitchen", taken)).toBe(true);
    const elsewhere = ctx({ instances: [inst({ zone: "bath", light: "lamp" })] });
    expect(recipeFitsZone(recipe(slot()), "kitchen", elsewhere)).toBe(true);
  });

  it("accepts any zone when no equipment is required", () => {
    expect(recipeFitsZone(recipe(slot({ required: false })), "bath", ctx())).toBe(true);
  });
});

describe("zonesForRecipe", () => {
  it("lists the zones in tree order, without those of a Solite box", () => {
    const all = zonesForRecipe(recipe(), ctx({ equipments: [lamp, boxLamp] }));
    expect(all.map((z) => z.id)).toEqual(["house", "floor", "kitchen", "bath"]);
    const lit = zonesForRecipe(recipe(slot()), ctx({ equipments: [lamp, boxLamp] }));
    expect(lit.map((z) => z.id)).toEqual(["kitchen"]);
  });
});
