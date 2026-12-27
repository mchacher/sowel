import { describe, it, expect } from "vitest";
import { typesOfferedOnEdit } from "./equipment-type-change.js";

describe("typesOfferedOnEdit (spec 190 FR7)", () => {
  it("offers shutter, awning, door and window to any of the four (spec 257)", () => {
    const covers = ["shutter", "awning", "door", "window"];
    expect(typesOfferedOnEdit("shutter")).toEqual(covers);
    expect(typesOfferedOnEdit("door")).toEqual(covers);
    expect(typesOfferedOnEdit("awning")).toEqual(covers);
    expect(typesOfferedOnEdit("window")).toEqual(covers);
  });

  it("offers only the current type to anything else", () => {
    expect(typesOfferedOnEdit("light_onoff")).toEqual(["light_onoff"]);
    expect(typesOfferedOnEdit("gate")).toEqual(["gate"]);
    expect(typesOfferedOnEdit("pool_cover")).toEqual(["pool_cover"]);
  });
});
