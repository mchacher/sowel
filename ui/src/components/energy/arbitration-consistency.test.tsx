import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act, screen } from "../../test-utils";
import { ArbitrationSurface } from "./ArbitrationSurface";
import { useArbiter } from "../../store/useArbiter";
import { useEquipments } from "../../store/useEquipments";
import { useZones } from "../../store/useZones";
import * as api from "../../api";
import type {
  ArbiterLoadState,
  ArbiterPublicState,
  ArbiterTimeline as ArbiterTimelineData,
} from "../../types";

/**
 * Spec 165 — the point of the spec, asserted end to end: the roster pill and
 * the ribbon must say the same word for the same load at the same instant.
 * Before, each half resolved its own state (the browser flattened four arrays,
 * the engine replayed the journal), which is how spec 164's `granted-idle`
 * came to exist on the ribbon alone (#732).
 */
vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getArbiterState: vi.fn().mockRejectedValue(new Error("no network in test")),
  getArbiterTimeline: vi.fn(),
}));

const mockTimeline = api.getArbiterTimeline as unknown as ReturnType<typeof vi.fn>;

function seed(state: ArbiterLoadState): void {
  const publicState: ArbiterPublicState = {
    enabled: true,
    state: "active",
    availableSurplusW: 1200,
    productionDetected: true,
    loads: [
      {
        equipmentId: "heater",
        equipmentName: "Chauffe-eau",
        state,
        watts: 2200,
        needW: null,
        shortfallW: null,
        toleratedImportW: null,
        sinceIso: "2026-08-27T08:00:00.000Z",
      },
    ],
    engageMarginW: 100,
    dormant: false,
    grants: [],
    pending: [],
    suspensions: [],
    idle: [],
    priority: ["heater"],
    journal: [],
    surplusSeries: [],
  };
  useArbiter.setState({ state: publicState, loading: false });
  useEquipments.setState({ equipments: [] });
  useZones.setState({ tree: [] });

  const timeline: ArbiterTimelineData = {
    windowStartIso: "2026-08-27T02:00:00.000Z",
    windowEndIso: "2026-08-27T08:00:00.000Z",
    stepMin: 15,
    // The ribbon's CURRENT cell is the last one: same load, same instant.
    loads: [{ equipmentId: "heater", name: "Chauffe-eau", quarters: [state] }],
    surplus: [],
    journal: [],
  };
  mockTimeline.mockResolvedValue(timeline);
}

/** The word the ribbon puts on its current cell: what follows the name and the
 *  time in its accessible label, « Chauffe-eau, 8:00, waiting » (spec 197,
 *  FR-E5.7). The state may hold a comma of its own (« granted, idle »). */
function ribbonCellLabel(): string {
  const cells = [...document.querySelectorAll("button[data-q]")];
  expect(cells, "the ribbon rendered no cell").not.toHaveLength(0);
  return cells.at(-1)?.getAttribute("aria-label")?.split(", ").slice(2).join(", ").trim() ?? "";
}

describe("spec 165 — the two halves of the surface agree", () => {
  beforeEach(() => {
    useArbiter.setState({ state: null, loading: false, timelineRev: 0 });
    mockTimeline.mockReset();
  });

  // #960 — `suspended` joined the list: the ribbon used to fold it into
  // unmanaged or idle while the pill said "Pilotage manuel", which is the very
  // divergence this file exists to forbid.
  const CASES: ArbiterLoadState[] = [
    "granted",
    "granted-idle",
    "pending",
    "unmanaged",
    "suspended",
    "idle",
  ];

  for (const state of CASES) {
    it(`says the same word in the pill and on the ribbon for "${state}"`, async () => {
      seed(state);
      await act(async () => {
        render(<ArbitrationSurface />);
      });

      const pill = screen.getAllByRole("row")[1].querySelector("span.rounded-full");
      expect(pill, "the roster rendered no pill").toBeTruthy();
      // #807 - granted-idle carries a second, shorter label for phones (the
      // full one is 150 px and breaks the row there). The word the desktop
      // shows is the last labelled span; every other state has none and falls
      // back to the pill's own text.
      const labels = [...(pill?.querySelectorAll("span") ?? [])].filter(
        (el) => (el.textContent ?? "").trim().length > 0,
      );
      const word = (labels.at(-1)?.textContent ?? pill?.textContent ?? "").trim();
      expect(word).toBeTruthy();
      // The cell's label says it in lower case, mid-sentence.
      expect(ribbonCellLabel()).toBe(word.toLowerCase());
    });
  }
});
