import { describe, expect, it } from "vitest";
import { enumToNumber } from "../history/history-writer.js";
import { resolveHistorize } from "./history-defaults.js";
import { historyEnumValues, OPERATION_MODE_VALUES } from "./thermostat-contract.js";

describe("a thermostat's mode in the history (#1381)", () => {
  it("is recorded by default, with its category or its core alias alone", () => {
    expect(resolveHistorize(null, "operationMode", "generic")).toBe(true);
    expect(resolveHistorize(null, "mode", "operation_mode")).toBe(true);
    expect(resolveHistorize(0, "operationMode", "operation_mode")).toBe(false);
    expect(resolveHistorize(null, "fanSpeed", "generic")).toBe(false);
  });

  it("is encoded with the common vocabulary, declared or not", () => {
    const common = [...OPERATION_MODE_VALUES];
    const mode = { alias: "operationMode", category: "generic" };
    expect(historyEnumValues(mode)).toEqual(common);
    expect(historyEnumValues({ ...mode, enumValues: ["cool", "heat"] })).toEqual(common);
    expect(enumToNumber("heat", historyEnumValues({ ...mode, enumValues: ["heat", "off"] }))).toBe(
      1,
    );
    expect(enumToNumber("off", historyEnumValues({ ...mode, enumValues: ["heat", "off"] }))).toBe(
      5,
    );
  });

  it("keeps the list of a mode with words of its own, and of any other enum", () => {
    const own = ["HEAT_PUMP", "cool", "off"];
    expect(historyEnumValues({ alias: "m", category: "operation_mode", enumValues: own })).toEqual(
      own,
    );
    expect(historyEnumValues({ alias: "x", category: "generic", enumValues: ["a"] })).toEqual([
      "a",
    ]);
    expect(historyEnumValues({ alias: "x", category: "generic" })).toBeNull();
  });
});
