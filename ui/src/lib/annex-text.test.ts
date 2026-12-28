import { describe, it, expect } from "vitest";
import type { TFunction } from "i18next";
import { ApiError } from "../api/client";
import { annexDetailText, annexErrorText } from "./annex-text";
import { annexOrderErrorText } from "../components/annexes/useAnnexOrders";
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
    // #1374: the lookup of the box's name failed.
    const nameNotFound = "The name solite-b5a42c.local was not found: try the box's IP address";
    const inWords = 'annexes.error.nameNotFound{"name":"solite-b5a42c.local"}';
    expect(annexErrorText(new ApiError(502, nameNotFound), t)).toBe(inWords);
    expect(annexDetailText(nameNotFound, t)).toBe(inWords);
    expect(annexErrorText(new ApiError(409, "Annex limit reached (8)"), t)).toBe(
      'annexes.error.limit{"max":"8"}',
    );
    expect(annexErrorText(new ApiError(400, "Something new"), t)).toBe("Something new");
    // Review fix 9: the box's other refusals of the pairing.
    expect(annexErrorText(new ApiError(502, "The box refused Sowel's name or address"), t)).toBe(
      "annexes.error.linkRefused",
    );
    expect(
      annexErrorText(
        new ApiError(
          503,
          "The box is in safe mode and refuses the pairing: update it, or restart it, then attach it",
        ),
        t,
      ),
    ).toBe("annexes.error.safeMode");
    expect(
      annexErrorText(new ApiError(502, "The box refused the pairing request (HTTP 415)"), t),
    ).toBe('annexes.error.pairRefused{"status":"415"}');
    // Slice B — the owners' guard.
    expect(
      annexErrorText(new ApiError(409, 'Managed by the annex "Garage": change it on the box'), t),
    ).toBe('annexes.managed{"name":"Garage"}');
  });

  it("translates the link details", () => {
    expect(annexDetailText("The box has no live connection free", t)).toBe("annexes.detail.noSeat");
    // Review fixes (2026-12-05): the firmware's close codes 1013 and 4003.
    expect(
      annexDetailText("The box has no live connection free, or sent too many events; retrying", t),
    ).toBe("annexes.detail.tryAgainLater");
    expect(annexDetailText("The box refuses this address: use its IP address", t)).toBe(
      "annexes.error.refusesAddress",
    );
    expect(annexDetailText("Connection lost (code 1006)", t)).toBe(
      'annexes.detail.lost{"code":"1006"}',
    );
  });

  it("suggests the IP address in both languages when the name is not found (#1374)", () => {
    expect((en as Record<string, string>)["annexes.error.nameNotFound"]).toContain("IP address");
    expect((fr as Record<string, string>)["annexes.error.nameNotFound"]).toContain("adresse IP");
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

describe("annex order failures (slice C)", () => {
  it("words the link loss, the unsent order and the safe mode; shows any other refusal as the box gave it", () => {
    expect(annexOrderErrorText(new ApiError(503, "Annex unreachable"), t)).toBe(
      "annexes.order.unreachable",
    );
    expect(annexOrderErrorText(new ApiError(502, "Annex busy: the order was not sent"), t)).toBe(
      "annexes.order.notSent",
    );
    expect(annexOrderErrorText(new ApiError(502, "Safe mode: the engine is stopped"), t)).toBe(
      "annexes.order.safeMode",
    );
    expect(annexOrderErrorText(new ApiError(502, "device did not answer"), t)).toBe(
      'annexes.order.refused{"reason":"device did not answer"}',
    );
    expect(
      annexOrderErrorText(
        new ApiError(502, "No answer from the annex: the order may still be carried out"),
        t,
      ),
    ).toBe("annexes.order.noAnswer");
    // Sowel's own refusal is not blamed on the box.
    expect(annexOrderErrorText(new ApiError(400, "Equipment is disabled"), t)).toBe(
      "Equipment is disabled",
    );
  });

  it("has every order text and the meter line in both languages", () => {
    for (const key of [
      "annexes.order.unreachable",
      "annexes.order.detached",
      "annexes.order.notSent",
      "annexes.order.noAnswer",
      "annexes.order.safeMode",
      "annexes.order.refused",
      "annexes.card.retypedMeters_one",
      "annexes.card.retypedMeters_other",
    ]) {
      for (const locale of [en, fr] as Record<string, string>[]) {
        expect(locale[key]).toBeTruthy();
        expect(locale[key]).not.toMatch(/[·—]/);
      }
    }
  });
});
