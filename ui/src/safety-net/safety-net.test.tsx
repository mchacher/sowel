// ============================================================
// The equipment safety net, interface side
//
// Freezes, for every type of equipment and with devices the published plugins
// declare, what the creation form binds, what each surface shows and what each
// control sends. The core's side is `src/equipments/safety-net.test.ts`, on the
// same tables, in `src/test-helpers/safety-net/`; it also proves that the
// objects used here are those the API returns.
//
// A failure here means that an existing installation changes. A refactor makes
// none. A fix changes the lines of its defect in `known-defects.ts`, no other.
// ============================================================

import i18n from "i18next";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { CASES, EQUIPMENTS } from "../../../src/test-helpers/safety-net/cases";
import {
  expectedOffer,
  expectedSurfaces,
  expectedUiPlan,
} from "../../../src/test-helpers/safety-net/expected";
import {
  type State,
  equipmentView,
  formatLine,
  parseLine,
} from "../../../src/test-helpers/safety-net/view";
import { useAuth } from "../store/useAuth";
import type { User } from "../types";
import { boundByForm, boundByOffer } from "./binding";
import { answerApi, surfacesOf } from "./surfaces";

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  getDevice: vi.fn(),
  createEquipment: vi.fn(),
  getEquipments: vi.fn(async () => []),
  addDataBinding: vi.fn(),
  addOrderBinding: vi.fn(),
  getEquipment: vi.fn(),
  getHistoryBindings: vi.fn(async () => []),
  executeEquipmentOrder: vi.fn(),
  executeZoneOrder: vi.fn(),
  // A camera's arrows lie on its picture.
  fetchCameraSnapshot: vi.fn(async () => ({ picture: new Blob(["picture"]), takenAt: "" })),
}));

describe("what the form binds", () => {
  it.each(CASES)("$name", async (created) => {
    // The form asks for names. What Sowel then stores is the core test's business.
    const asked = (texts: readonly string[]) =>
      texts.map((text) => formatLine({ ...parseLine(text), stored: undefined, hidden: false }));
    const { data, orders } = expectedUiPlan(created.name);
    expect(await boundByForm(created)).toEqual({ data: asked(data), orders: asked(orders) });
  });
});

describe("what « New bindings available » offers", () => {
  it.each(EQUIPMENTS)("$name", async (equipment) => {
    const view = equipmentView(equipment, equipment.bindings, "on");
    expect(await boundByOffer(view, equipment.measuresOnly)).toEqual(expectedOffer(equipment.name));
  });
});

describe("what each surface shows and sends", () => {
  beforeAll(async () => {
    const observer = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    vi.stubGlobal("IntersectionObserver", observer);
    vi.stubGlobal("ResizeObserver", observer);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picture");
    vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
    // Charts wait for an answer that never comes.
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    vi.stubGlobal("confirm", () => true);
    vi.useFakeTimers();
    await i18n.changeLanguage("en");
    answerApi();
  });
  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(EQUIPMENTS)("$name", async (equipment) => {
    const { name, bindings, derived } = equipment;
    const look = (state: State, reading?: string | null) => {
      vi.setSystemTime(new Date(2026, 11, 28, 10, 0, 0));
      return surfacesOf(equipmentView(equipment, bindings, state, reading));
    };
    expect({ on: await look("on", derived?.[0]), off: await look("off", derived?.[1]) }).toEqual(
      expectedSurfaces(name),
    );
  });

  // A rule, not a table: the core refuses every order of a disabled equipment,
  // so a control that sends one can only fail. The orders of a whole zone
  // (`allLightsOff`) go to the others. An administrator's page has more controls.
  it.each(EQUIPMENTS)("$name, disabled, sends nothing", async (equipment) => {
    vi.setSystemTime(new Date(2026, 11, 28, 10, 0, 0));
    useAuth.setState({ user: { role: "admin" } as User });
    onTestFinished(() => useAuth.setState({ user: null }));
    const view = equipmentView(equipment, equipment.bindings, "on", equipment.derived?.[0]);
    const sent = Object.entries(await surfacesOf({ ...view, enabled: false })).flatMap(
      ([surface, line]) =>
        (line.split(" >> ")[1]?.split("; ") ?? [])
          .filter(
            (control) => !/: all[A-Z]\w*(=.*)?$/.test(control) && !control.endsWith(": nothing"),
          )
          .map((control) => `${surface}, ${control}`),
    );
    expect(sent).toEqual([]);
  });
});
