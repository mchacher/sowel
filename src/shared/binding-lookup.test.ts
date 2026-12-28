import { describe, it, expect } from "vitest";
import { EQUIPMENTS } from "../test-helpers/safety-net/cases.js";
import { equipmentView } from "../test-helpers/safety-net/view.js";
import { findDataByCategory, findOrderByCategory, pointsOf } from "./binding-lookup.js";

describe("findOrderByCategory", () => {
  it("matches the first binding by category", () => {
    const bindings = [
      { alias: "state", category: "toggle_power" as const },
      { alias: "brightness", category: "set_brightness" as const },
    ];
    expect(findOrderByCategory(bindings, ["toggle_power"])).toEqual(bindings[0]);
  });

  it("matches any of several categories", () => {
    const bindings = [{ alias: "shutter_state", category: "pool_cover_move" as const }];
    expect(findOrderByCategory(bindings, ["pool_cover_move", "shutter_move"])).toEqual(bindings[0]);
  });

  it("falls back to aliasFallbacks when no category matches", () => {
    const bindings = [
      { alias: "state", category: undefined },
      { alias: "brightness", category: undefined },
    ];
    expect(findOrderByCategory(bindings, ["toggle_power"], ["state"])).toEqual(bindings[0]);
  });

  it("falls back to aliasPatterns when no category nor alias matches", () => {
    const bindings = [{ alias: "shutter2_state", category: undefined }];
    expect(
      findOrderByCategory(bindings, ["shutter_move"], ["state"], [/^shutter\d*_state$/]),
    ).toEqual(bindings[0]);
  });

  it("prefers category over alias when both match", () => {
    const bindings = [
      { alias: "state", category: undefined },
      { alias: "shutter_state", category: "shutter_move" as const },
    ];
    expect(findOrderByCategory(bindings, ["shutter_move"], ["state"])).toEqual(bindings[1]);
  });

  it("returns undefined when nothing matches", () => {
    const bindings = [{ alias: "brightness", category: "set_brightness" as const }];
    expect(findOrderByCategory(bindings, ["toggle_power"], ["state"])).toBeUndefined();
  });

  it("returns undefined for an empty bindings array", () => {
    expect(findOrderByCategory([], ["toggle_power"], ["state"])).toBeUndefined();
  });

  it("when multiple bindings match the category list, the first one wins (Array.find order)", () => {
    const bindings = [
      { alias: "first", category: "toggle_power" as const },
      { alias: "second", category: "toggle_power" as const },
      { alias: "third", category: "toggle_power" as const },
    ];
    // Both `first` and `third` carry toggle_power; `second` carries toggle_power.
    // The resolver scans bindings in array order regardless of the categories
    // argument order, so `first` wins.
    expect(findOrderByCategory(bindings, ["toggle_power", "toggle_power"])).toEqual(bindings[0]);
  });
});

describe("findDataByCategory", () => {
  it("matches by data category", () => {
    const bindings = [
      { alias: "temperature", category: "temperature" as const },
      { alias: "humidity", category: "humidity" as const },
    ];
    expect(findDataByCategory(bindings, ["humidity"])).toEqual(bindings[1]);
  });

  it("falls back to alias when category is missing", () => {
    const bindings = [{ alias: "state", category: undefined }];
    expect(findDataByCategory(bindings, ["on_off_state"], ["state"])).toEqual(bindings[0]);
  });

  it("prefers category over alias when both match (spec 110 invariant)", () => {
    // A light_onoff bound through z2m: alias="state" and category="on_off_state".
    // Both filters match; we must consistently pick the category-resolved one.
    const bindings = [{ alias: "state", category: "on_off_state" as const }];
    expect(findDataByCategory(bindings, ["on_off_state"], ["state"])).toEqual(bindings[0]);
  });
});

describe("solar channel resolution (spec 152)", () => {
  it("resolves the solar command independently of the main on/off", () => {
    const bindings = [
      { alias: "state", category: "toggle_power" as const },
      { alias: "solar", category: "solar_toggle" as const },
    ];
    expect(findOrderByCategory(bindings, ["solar_toggle"], ["solar"])).toEqual(bindings[1]);
    // The main resolver never picks the solar binding.
    expect(findOrderByCategory(bindings, ["toggle_power", "toggle_power"], ["state"])).toEqual(
      bindings[0],
    );
  });

  it("resolves solar on a solar-only equipment (no main on/off, e.g. Calypso)", () => {
    const bindings = [{ alias: "solar", category: "solar_toggle" as const }];
    expect(findOrderByCategory(bindings, ["solar_toggle"], ["solar"])).toEqual(bindings[0]);
    // No main channel to resolve.
    expect(
      findOrderByCategory(bindings, ["toggle_power", "toggle_power"], ["state"]),
    ).toBeUndefined();
  });

  it("resolves solar_state data distinctly from the main on_off_state", () => {
    const bindings = [
      { alias: "state", category: "on_off_state" as const },
      { alias: "solar_state", category: "solar_state" as const },
    ];
    expect(findDataByCategory(bindings, ["solar_state"], ["solar_state"])).toEqual(bindings[1]);
    expect(findDataByCategory(bindings, ["on_off_state"], ["state"])).toEqual(bindings[0]);
  });
});

describe("pointsOf", () => {
  const point = (alias: string, category?: string) => ({ alias, category });
  const role = { categories: ["on"], aliases: ["state"], patterns: [/^relay\d$/] };

  it("returns every point of the first step that has any, in list order", () => {
    const list = [point("state"), point("b", "on"), point("relay1"), point("a", "on")];
    expect(pointsOf(list, role)).toEqual([list[1], list[3]]);
    expect(pointsOf([list[2], list[0]], role)).toEqual([list[0]]);
    expect(pointsOf([list[2], point("relay2"), point("other")], role)).toHaveLength(2);
    expect(pointsOf([point("other")], role)).toEqual([]);
  });

  /** The resolver of spec 110, as it was in the core and in the interface. */
  function formerFind<T extends { alias: string; category?: string }>(
    bindings: readonly T[],
    categories: readonly string[],
    aliases?: readonly string[],
    patterns?: readonly RegExp[],
  ): T | undefined {
    const byCategory = bindings.find(
      (b) => b.category !== undefined && categories.includes(b.category),
    );
    if (byCategory) return byCategory;
    if (aliases && aliases.length > 0) {
      const byAlias = bindings.find((b) => aliases.includes(b.alias));
      if (byAlias) return byAlias;
    }
    if (patterns && patterns.length > 0) {
      return bindings.find((b) => patterns.some((re) => re.test(b.alias)));
    }
    return undefined;
  }

  it("answers as the former resolver on every equipment of the net", () => {
    for (const { name, type, bindings } of EQUIPMENTS) {
      const { dataBindings, orderBindings } = equipmentView({ name, type }, bindings, "on");
      for (const list of [dataBindings, orderBindings] as {
        alias: string;
        category?: string;
      }[][]) {
        const categories = [...new Set(list.flatMap((b) => b.category ?? [])), "absent"];
        const aliases = [undefined, [], ["state"], ["position", "brightness"], ["power"]];
        const patterns = [undefined, [], [/^shutter\d*_state$/], [/_\d+$/, /^o/]];
        for (const category of categories)
          for (const alias of aliases)
            for (const pattern of patterns)
              expect(
                pointsOf(list, { categories: [category], aliases: alias, patterns: pattern })[0],
              ).toBe(formerFind(list, [category], alias, pattern));
      }
    }
  });
});
