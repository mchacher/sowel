import { describe, it, expect } from "vitest";
import type { TFunction } from "i18next";
import { ApiError } from "../api/client";
import { annexDetailText, annexErrorText } from "./annex-text";
import en from "../i18n/locales/en.json";
import fr from "../i18n/locales/fr.json";

// Spec 230 — the server's English refusals and link details, in the user's words.

const t = ((key: string, params?: Record<string, string>) =>
  `${key}${params ? JSON.stringify(params) : ""}`) as unknown as TFunction;

describe("annex texts", () => {
  it("translates each refusal of the attach, with its value when it has one", () => {
    expect(annexErrorText(new ApiError(400, "Invalid pairing code"), t)).toBe(
      "annexes.error.invalidCode",
    );
    expect(annexErrorText(new ApiError(502, "No answer from http://192.168.1.42"), t)).toBe(
      'annexes.error.noAnswer{"address":"http://192.168.1.42"}',
    );
    expect(annexErrorText(new ApiError(409, "Annex limit reached (8)"), t)).toBe(
      'annexes.error.limit{"max":"8"}',
    );
    expect(annexErrorText(new ApiError(400, "Something new"), t)).toBe("Something new");
    // Slice B — the owners' guard.
    expect(
      annexErrorText(new ApiError(409, 'Managed by the annex "Garage": change it on the box'), t),
    ).toBe('annexes.managed{"name":"Garage"}');
  });

  it("translates the link details", () => {
    expect(annexDetailText("The box has no live connection free", t)).toBe("annexes.detail.noSeat");
    expect(annexDetailText("Connection lost (code 1006)", t)).toBe(
      'annexes.detail.lost{"code":"1006"}',
    );
  });

  it("has every annex key in both languages, without a middle dot or an em dash", () => {
    const keys = (o: Record<string, string>) =>
      Object.keys(o).filter((k) => k.startsWith("annexes."));
    expect(keys(fr)).toEqual(keys(en));
    for (const k of keys(en)) {
      for (const text of [(en as Record<string, string>)[k], (fr as Record<string, string>)[k]]) {
        expect(text).not.toMatch(/[·—]/);
      }
    }
  });
});
