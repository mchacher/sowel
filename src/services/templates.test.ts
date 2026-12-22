import { describe, it, expect } from "vitest";
import { fillEnv, fillTemplate, placeholdersOf, UnknownPlaceholderError } from "./templates.js";

describe("fillTemplate", () => {
  it("fills every placeholder", () => {
    expect(fillTemplate("mqtt://{{a.b}}:{{ c }}", { "a.b": "host", c: "1883" })).toBe(
      "mqtt://host:1883",
    );
  });

  it("refuses an unknown placeholder instead of leaving it", () => {
    expect(() => fillTemplate("{{nope}}", {})).toThrow(UnknownPlaceholderError);
    expect(() => fillTemplate("{{toString}}", {})).toThrow(UnknownPlaceholderError);
  });

  it("never expands a value, nor reads $ sequences in it", () => {
    expect(fillTemplate("{{a}}", { a: "{{b}} $& $1", b: "leak" })).toBe("{{b}} $& $1");
  });
});

describe("fillEnv", () => {
  it("leaves out a variable whose only value is empty, and keeps the others", () => {
    expect(fillEnv({ USER: "{{u}}", URL: "x{{u}}", FLAG: "1", EMPTY: "" }, { u: "" })).toEqual([
      "URL=x",
      "FLAG=1",
      "EMPTY=",
    ]);
  });
});

describe("placeholdersOf", () => {
  it("lists them in order", () => {
    expect(placeholdersOf("{{a}} and {{ b.c }}")).toEqual(["a", "b.c"]);
  });
});
