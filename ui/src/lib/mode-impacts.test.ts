import { describe, expect, it } from "vitest";
import type { EquipmentWithDetails, RecipeInfo } from "../types";
import { impactInstanceLabel, orderDetail } from "./mode-impacts";
import fr from "../i18n/locales/fr.json";

// #1566: what a mode does, said the same way on both screens.

const t = ((key: string) => (fr as Record<string, string>)[key] ?? key) as unknown as Parameters<
  typeof orderDetail
>[2];

const equipment = (type: string, orders: object[] = [], data: object[] = []) =>
  ({
    id: "e",
    name: "E",
    type,
    orderBindings: orders,
    dataBindings: data,
  }) as unknown as EquipmentWithDetails;

const say = (eq: EquipmentWithDetails | undefined, orderAlias: string, value: unknown) =>
  orderDetail({ type: "order", equipmentId: "e", orderAlias, value }, eq, t);

describe("orderDetail", () => {
  it("reads a relay heater as eco or comfort, whatever the form of the value", () => {
    const relay = equipment("heater", [{ alias: "state", category: "light_toggle" }]);
    expect([true, "ON", false, "OFF"].map((v) => say(relay, "state", v))).toEqual([
      "Éco",
      "Éco",
      "Confort",
      "Confort",
    ]);
  });

  it("finds the relay's order by its category, whatever its alias", () => {
    const relay = equipment("heater", [{ alias: "power", category: "toggle_power" }]);
    expect(say(relay, "power", "ON")).toBe("Éco");
  });

  it("reads a pilot-wire module's mode, and leaves its state order alone", () => {
    const pilot = equipment("heater", [
      { alias: "pilot_wire_mode", category: "set_pilot_wire_mode" },
      { alias: "state", category: "light_toggle" },
    ]);
    expect(say(pilot, "pilot_wire_mode", "frost_protection")).toBe("Hors gel");
    expect(say(pilot, "state", true)).toBe("state = true");
  });

  it("keeps the wording of the other equipments", () => {
    expect(say(equipment("shutter"), "state", "OPEN")).toBe(fr["controls.open"]);
    expect(say(equipment("door"), "state", "CLOSE")).toBe(fr["controls.close"]);
    expect(say(equipment("light_onoff"), "turn_on", false)).toBe(fr["controls.off"]);
    expect(say(equipment("switch"), "state", "ON")).toBe(fr["controls.on"]);
    expect(say(undefined, "state", true)).toBe("state = true");
  });

  it("reads a setpoint in degrees, whatever its alias", () => {
    const pac = equipment("thermostat", [{ alias: "setpoint", category: "set_setpoint" }]);
    expect(say(pac, "setpoint", 17)).toMatch(/^Consigne 17[.,]0\s°C$/);
    expect(say(pac, "setpoint", "19.5")).toMatch(/^Consigne 19[.,]5\s°C$/);
    const pool = equipment("pool_heat_pump", [
      { alias: "water", category: "set_pool_temperature_setpoint" },
    ]);
    expect(say(pool, "water", 28)).toMatch(/^Consigne 28[.,]0\s°C$/);
    expect(say(pac, "setpoint", null)).toBe("setpoint = null");
  });
});

describe("impactInstanceLabel", () => {
  const recipe = {
    id: "presence-thermostat",
    name: "Presence thermostat",
    description: "",
    slots: [{ id: "heaters", name: "", description: "", type: "equipment", required: true }],
    i18n: { fr: { name: "Thermostat présence", description: "" } },
  } as unknown as RecipeInfo;
  const equipments = ["PAC", "Poêle", "C"].map((name) => ({ id: name, name }));
  const instances = [
    { id: "1", recipeId: recipe.id, params: { heaters: "PAC" } },
    { id: "2", recipeId: recipe.id, params: { heaters: "Poêle" } },
    { id: "3", recipeId: recipe.id, params: { heaters: ["PAC", "Poêle", "C"] } },
    { id: "4", recipeId: "gone", params: {} },
  ];
  const label = (id: string, lang = "fr") =>
    impactInstanceLabel(id, instances, [recipe], equipments, lang);

  it("tells two instances of a recipe apart by their equipment", () => {
    expect(label("1")).toBe("Thermostat présence, PAC");
    expect(label("2", "en")).toBe("Presence thermostat, Poêle");
    expect(label("3")).toBe("Thermostat présence, PAC, Poêle +1");
  });

  it("falls back to an id when the recipe or the instance is unknown", () => {
    expect(label("4")).toBe("gone");
    expect(label("nope")).toBe("nope");
  });
});
