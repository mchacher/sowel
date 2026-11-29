import { describe, it, expect } from "vitest";
import en from "./locales/en.json";
import fr from "./locales/fr.json";

// #1343: no middle dot (U+00B7) and no em dash (U+2014) in what the
// interface shows. A separator reads as a comma, a colon, a line break or two
// elements; an em dash in a sentence becomes a colon, a comma or a full stop.
// The en dash with spaces (U+2013) stays allowed, next to decimal numbers.
// The components are held to the same rule by eslint/display-text.js.

const FORBIDDEN = /[\u00b7\u2014]/;

function offenders(locale: Record<string, string>): string[] {
  return Object.entries(locale)
    .filter(([, value]) => FORBIDDEN.test(value))
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
}

describe("No middle dot or em dash in the locales (#1343)", () => {
  it("en.json", () => {
    expect(offenders(en as Record<string, string>)).toEqual([]);
  });

  it("fr.json", () => {
    expect(offenders(fr as Record<string, string>)).toEqual([]);
  });
});
