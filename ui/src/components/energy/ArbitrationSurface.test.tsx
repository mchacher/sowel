import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "../../test-utils";
import { ArbitrationSurface } from "./ArbitrationSurface";
import { useArbiter } from "../../store/useArbiter";
import { useEquipments } from "../../store/useEquipments";
import { useZones } from "../../store/useZones";
import type { ArbiterLoadInfo, ArbiterPublicState } from "../../types";

// The mounted surface calls the arbiter store's fetch() on mount; stub the
// network call so the state we seed via setState is what renders.
vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getArbiterState: vi.fn().mockRejectedValue(new Error("no network in test")),
}));

/** Spec 165 — the roster renders `loads` verbatim; every case is one row. */
function load(over: Partial<ArbiterLoadInfo> & { equipmentId: string }): ArbiterLoadInfo {
  return {
    equipmentName: over.equipmentId,
    state: "idle",
    watts: null,
    needW: null,
    shortfallW: null,
    toleratedImportW: null,
    ...over,
  };
}

function fullState(over: Partial<ArbiterPublicState> = {}): ArbiterPublicState {
  return {
    enabled: true,
    state: "active",
    availableSurplusW: -1091,
    productionDetected: true,
    loads: [],
    engageMarginW: 100,
    dormant: false,
    grants: [],
    pending: [],
    suspensions: [],
    idle: [],
    priority: [],
    journal: [],
    surplusSeries: [],
    ...over,
  };
}

function seed(over: Partial<ArbiterPublicState>): void {
  useArbiter.setState({ state: fullState(over), loading: false });
  useEquipments.setState({ equipments: [] });
  useZones.setState({ tree: [] });
}

describe("ArbitrationSurface roster (#561, spec 165)", () => {
  beforeEach(() => {
    useArbiter.setState({ state: null, loading: false });
  });

  it("renders a waiting load with its need/load/tolerated figures", () => {
    seed({
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe Piscine",
          state: "pending",
          watts: 600,
          needW: 400,
          toleratedImportW: 300,
          reasonWaiting: "insufficient-surplus:0",
        }),
      ],
    });
    render(<ArbitrationSurface />);

    // Once in its row, once in the context panel naming what switches next.
    expect(screen.getAllByText("Pompe Piscine")).toHaveLength(2);
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(screen.getByText("400 W")).toBeTruthy(); // need
    expect(screen.getByText("600 W")).toBeTruthy(); // load
    expect(screen.getByText("tolerated import 300 W")).toBeTruthy();
  });

  it("shows a running must-run fallback as unmanaged, never waiting (#491)", () => {
    seed({
      loads: [
        load({
          equipmentId: "pac",
          equipmentName: "PAC Piscine",
          state: "unmanaged",
          watts: 1800,
          toleratedImportW: 200,
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("Running (unmanaged)")).toBeTruthy();
    expect(screen.queryByText("Waiting")).toBeNull();
  });

  it("renders a declared load with no claim as 'At rest' with its rating (#561)", () => {
    seed({ loads: [load({ equipmentId: "pac", equipmentName: "PAC", watts: 1500 })] });
    render(<ArbitrationSurface />);

    expect(screen.getByText("PAC")).toBeTruthy();
    expect(screen.getByText("At rest")).toBeTruthy();
    // #807 - thousands are separated by a thin space in the DOM; testing-library
    // normalizes it back to a plain one, which is what the matcher sees.
    expect(screen.getByText("1,500 W")).toBeTruthy();
  });

  it("shows a granted load consuming nothing as 'Granted, idle' (spec 164/165)", () => {
    seed({
      loads: [
        load({
          equipmentId: "heater",
          equipmentName: "Chauffe-eau",
          state: "granted-idle",
          watts: 2200,
          sinceIso: "2026-08-27T08:00:00.000Z",
        }),
      ],
    });
    render(<ArbitrationSurface />);

    // The gap issue #732 left open: the ribbon knew, the roster did not.
    expect(screen.getByText("Granted, idle")).toBeTruthy();
    // #807 - the phone pill says just "Granted" (the full label is too long
    // for the row there); the dimmed dot carries the distinction there. Above
    // 640 px only the full label shows.
    expect(screen.getByText("Granted").className).toContain("sm:hidden");
    expect(screen.getByText("Granted, idle").className).toContain("hidden sm:inline");
  });

  it("shortens 'Running (unmanaged)' on a phone, where the gap cell says the rest (#1518)", () => {
    seed({
      loads: [
        load({ equipmentId: "pump", equipmentName: "Pompe", state: "unmanaged", watts: 600 }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("Running").className).toContain("sm:hidden");
    expect(screen.getByText("Running (unmanaged)").className).toContain("hidden sm:inline");
    expect(screen.getByText("outside arbitration")).toBeTruthy();
  });

  it("renders a suspended load with no figures", () => {
    seed({
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          state: "suspended",
          watts: 600,
          toleratedImportW: 300,
          untilIso: "2026-08-27T09:00:00.000Z",
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("Manual control")).toBeTruthy();
    expect(screen.queryByText("600 W")).toBeNull();
    expect(screen.queryByText("300 W")).toBeNull();
  });

  it("reads a waiting claim as at rest while dormant, and hides its need (#577)", () => {
    seed({
      dormant: true,
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          state: "pending",
          watts: 600,
          needW: 400,
          toleratedImportW: 300,
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("At rest")).toBeTruthy();
    expect(screen.queryByText("Waiting")).toBeNull();
    // #807 - the need is what it takes to start the load, so it survives the
    // night; what the night removes is the waiting, and the gap says so.
    expect(screen.getByText("400 W")).toBeTruthy();
    expect(screen.getByText("not requested")).toBeTruthy();
  });

  it("renders granted, waiting and at-rest loads together, in the order given", () => {
    seed({
      loads: [
        load({ equipmentId: "pac", equipmentName: "PAC", watts: 1500 }),
        load({ equipmentId: "heater", equipmentName: "Chauffe-eau", watts: 2000 }),
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          state: "granted",
          watts: 600,
          sinceIso: "2026-08-27T08:00:00.000Z",
        }),
        load({
          equipmentId: "pacp",
          equipmentName: "PAC Piscine",
          state: "pending",
          watts: 1800,
          needW: 1700,
          toleratedImportW: 200,
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("Granted")).toBeTruthy();
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(screen.getAllByText("At rest")).toHaveLength(2);

    // #616 — priority order comes from the read model; the surface must not
    // regroup by state.
    const names = screen
      .getAllByRole("row")
      .slice(1) // drop the header row
      // #807 - the cell now opens with the priority rank; drop it.
      .map((row) => row.querySelector("td")?.textContent?.replace(/^[0-9]+/, ""));
    expect(names).toEqual(["PAC", "Chauffe-eau", "Pompe", "PAC Piscine"]);
  });

  it("spells out the deficit context when the meter is importing", () => {
    seed({
      availableSurplusW: -1091,
      loads: [load({ equipmentId: "pac", equipmentName: "PAC", watts: 1500 })],
    });
    render(<ArbitrationSurface />);

    // Spec 197 — the words without the figure. #1162 — at every width: the
    // aside no longer says the deficit again beside the table.
    const line = screen.getByText("No load can start while the house imports.");
    expect(line.className).not.toContain("hidden");
  });

  it("keeps at most one line between the header and the table (#1162)", () => {
    seed({
      availableSurplusW: -1091,
      loads: [load({ equipmentId: "pac", equipmentName: "PAC", watts: 1500 })],
    });
    const { container } = render(<ArbitrationSurface />);
    expect(screen.queryByText("Who receives the solar surplus right now, and why.")).toBeNull();
    expect(screen.queryByText("Loads in priority order.")).toBeNull();
    const table = container.querySelector("table")!;
    const between = [...container.querySelectorAll("p")].filter(
      (p) => p.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(between.map((p) => p.textContent)).toEqual([
      "No load can start while the house imports.",
    ]);
  });

  it("says what the rank means in the equipment column's tooltip (#1162)", () => {
    seed({ loads: [load({ equipmentId: "pac", equipmentName: "PAC", watts: 1500 })] });
    render(<ArbitrationSurface />);
    const th = screen.getAllByRole("columnheader").find((h) => h.textContent === "Equipment");
    expect(th?.getAttribute("title")).toBe("Ranked by priority: number 1 gets the surplus first.");
  });
});

describe("ArbitrationSurface in deficit (spec 197, FR-E2)", () => {
  beforeEach(() => {
    useArbiter.setState({ state: null, loading: false });
  });

  const waiting = load({
    equipmentId: "ce",
    equipmentName: "Chauffe-eau",
    state: "pending",
    watts: 500,
    needW: 600,
    shortfallW: 5400,
  });

  it("says the deficit once, in the sticker, never as a negative surplus", () => {
    seed({ availableSurplusW: -4800, loads: [waiting] });
    const { container } = render(<ArbitrationSurface />);

    expect(screen.getByText("Deficit")).toBeTruthy();
    // #1162 — the aside no longer repeats the sticker.
    expect(screen.queryByText("Grid import")).toBeNull();
    expect(screen.queryByText("Available surplus")).toBeNull();
    // 4.8 kW once (sticker), and no « −4.8 kW » anywhere.
    expect(screen.getAllByText("4.8 kW")).toHaveLength(1);
    expect(container.textContent).not.toMatch(/[−-]4\.8/);
  });

  it("paints nothing red in a plain deficit", () => {
    seed({ availableSurplusW: -4800, loads: [waiting] });
    const { container } = render(<ArbitrationSurface />);
    const html = container.innerHTML;
    expect(html).not.toContain("--color-error");
    expect(html).toContain("--color-energy-grid");
  });

  it("writes « deficit » in a waiting row instead of its missing watts", () => {
    seed({ availableSurplusW: -4800, loads: [waiting] });
    render(<ArbitrationSurface />);
    expect(screen.getByText("deficit")).toBeTruthy();
    expect(screen.queryByText("5,400 W")).toBeNull();
  });

  it("brings the watts back, and the surplus words, once there is a surplus", () => {
    seed({ availableSurplusW: 300, loads: [{ ...waiting, shortfallW: 300 }] });
    render(<ArbitrationSurface />);
    expect(screen.getByText("Surplus")).toBeTruthy();
    expect(screen.queryByText("deficit")).toBeNull();
    // Once in the gap column, once in the sticker.
    expect(screen.getAllByText("300 W")).toHaveLength(2);
  });

  it("does not call a balanced house a deficit", () => {
    seed({ availableSurplusW: 0, loads: [waiting] });
    render(<ArbitrationSurface />);
    expect(screen.queryByText("Deficit")).toBeNull();
    expect(screen.queryByText("Grid import")).toBeNull();
    expect(screen.queryByText("deficit")).toBeNull();
  });

  it("keeps the degraded sticker as it was", () => {
    seed({ state: "degraded", availableSurplusW: null, loads: [waiting] });
    render(<ArbitrationSurface />);
    expect(screen.getByText("Degraded")).toBeTruthy();
    expect(screen.queryByText("Deficit")).toBeNull();
  });
});

describe("ArbitrationSurface need and gap columns (#807)", () => {
  beforeEach(() => {
    useArbiter.setState({ state: null, loading: false });
  });

  it("shows the need on every row that has watts, not only on a waiting one", () => {
    seed({
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          state: "granted",
          watts: 600,
          needW: 300,
        }),
        load({ equipmentId: "pac", equipmentName: "PAC", watts: 691, needW: 791 }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("300 W")).toBeTruthy(); // granted
    expect(screen.getByText("791 W")).toBeTruthy(); // at rest
  });

  it("renders a negative need as 0 W, never as a negative figure", () => {
    // A load tolerating more grid import than it draws starts with no surplus
    // at all. The engine keeps the figure truthful; the column rounds it up.
    seed({
      loads: [
        load({
          equipmentId: "pac",
          equipmentName: "PAC",
          watts: 691,
          needW: -209,
          toleratedImportW: 1000,
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("0 W")).toBeTruthy();
    expect(screen.queryByText("-209 W")).toBeNull();
  });

  it("renders a zero tolerance as 0 W, so the row arithmetic stays checkable", () => {
    seed({
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          watts: 600,
          needW: 700,
          toleratedImportW: 0,
        }),
      ],
    });
    render(<ArbitrationSurface />);

    // 600 + 100 margin - 0 = 700: a dash here would make that unverifiable.
    expect(screen.getByText("tolerated import 0 W")).toBeTruthy();
    expect(screen.getByText("700 W")).toBeTruthy();
  });

  it("writes the tolerated import under the need it helps compute, not in a column (#1518)", () => {
    seed({
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          watts: 600,
          needW: 400,
          toleratedImportW: 300,
        }),
        load({
          equipmentId: "heater",
          equipmentName: "Chauffe-eau",
          state: "suspended",
          toleratedImportW: 150,
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getAllByRole("columnheader")).toHaveLength(5);
    // The table takes the width the card has, and the panel moves beside it by
    // the CARD's width: a cap or a viewport breakpoint cuts the last column.
    const table = screen.getByRole("table");
    const row = table.closest(".flex")!;
    for (let el = table.parentElement; el && el !== row; el = el.parentElement) {
      expect(el.className).not.toMatch(/max-w-/);
    }
    expect(row.className).toContain("@4xl:flex-row");
    expect(row.className).not.toContain("lg:flex-row");
    expect(row.parentElement?.className).toContain("@container");

    const line = screen.getByText("tolerated import 300 W");
    expect(line.closest("td")?.textContent).toContain("400");
    // Desktop only: the narrow tables never showed this figure.
    expect(line.className).toContain("hidden lg:block");
    // A suspended row carries no figures, this one included.
    expect(screen.queryByText("tolerated import 150 W")).toBeNull();
  });

  it("separates thousands, by the language's rule (comma in English)", () => {
    seed({
      loads: [
        load({ equipmentId: "pacp", equipmentName: "PAC Piscine", watts: 1800, needW: 1850 }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("1,850 W")).toBeTruthy();
    expect(screen.queryByText("1850 W")).toBeNull();
  });

  it("gives every state a word in the gap column rather than a dash", () => {
    seed({
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          state: "granted",
          watts: 600,
          needW: 700,
        }),
        load({
          equipmentId: "heater",
          equipmentName: "Chauffe-eau",
          state: "granted-idle",
          watts: 624,
          needW: 574,
        }),
        load({ equipmentId: "pac", equipmentName: "PAC", watts: 691, needW: 0 }),
        load({
          equipmentId: "boiler",
          equipmentName: "Ballon",
          state: "unmanaged",
          watts: 800,
          needW: 900,
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getAllByText("covered")).toHaveLength(2); // granted + granted-idle
    expect(screen.getByText("not requested")).toBeTruthy(); // at rest
    expect(screen.getByText("outside arbitration")).toBeTruthy(); // unmanaged
  });

  it("shows the missing watts of a waiting claim", () => {
    seed({
      availableSurplusW: 1200,
      loads: [
        load({
          equipmentId: "pacp",
          equipmentName: "PAC Piscine",
          state: "pending",
          watts: 1800,
          needW: 1850,
          shortfallW: 650,
          toleratedImportW: 50,
          reasonWaiting: "insufficient-surplus:1200",
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("650 W")).toBeTruthy();
    // Spec 197 — no « waiting for surplus » sub-line: the pill says it.
    expect(screen.queryByText("waiting for surplus")).toBeNull();
  });

  it("names the blocking reason when the surplus is there but the claim is not granted", () => {
    seed({
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          state: "pending",
          watts: 600,
          needW: 700,
          shortfallW: 0,
          reasonWaiting: "min-off-cooldown",
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("cooling down")).toBeTruthy();
    // Nothing is missing, so no gap figure and no "waiting for surplus" line.
    expect(screen.queryByText("0 W")).toBeNull();
    expect(screen.queryByText("waiting for surplus")).toBeNull();
  });

  it("says a load gives way while the surplus is kept for a higher one (spec 270)", () => {
    seed({
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          state: "pending",
          watts: 600,
          needW: 700,
          shortfallW: 0,
          reasonWaiting: "handover",
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("giving way")).toBeTruthy();
  });

  it("falls back to the confirming window for an unrecognised waiting reason", () => {
    seed({
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          state: "pending",
          watts: 600,
          needW: 700,
          shortfallW: 0,
          reasonWaiting: "insufficient-surplus:5000",
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("confirming")).toBeTruthy();
  });

  it("names the load about to switch, and what it is short by", () => {
    seed({
      availableSurplusW: 1200,
      loads: [
        load({
          equipmentId: "pump",
          equipmentName: "Pompe",
          state: "granted",
          watts: 600,
          needW: 400,
        }),
        load({
          equipmentId: "pacp",
          equipmentName: "PAC Piscine",
          state: "pending",
          watts: 1800,
          needW: 1850,
          shortfallW: 650,
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("Next to switch")).toBeTruthy();
    // Once in its roster row, once in the panel.
    expect(screen.getAllByText("PAC Piscine")).toHaveLength(2);
    // Spec 197 — the threshold, read as a surplus; the shortfall stays in the
    // roster. The label shows at every width (no `hidden` on it).
    expect(screen.getByText("Will start from 1,850 W of surplus")).toBeTruthy();
    expect(screen.getByText("Next to switch").className).not.toContain("hidden");
  });

  it("states the arithmetic with the configured margin, in the need column's tooltip", () => {
    seed({
      engageMarginW: 250,
      loads: [load({ equipmentId: "pump", equipmentName: "Pompe", watts: 600, needW: 850 })],
    });
    render(<ArbitrationSurface />);

    // #1162 — the line under the table moved into the header's tooltip.
    const th = screen.getAllByRole("columnheader").find((h) => h.textContent === "Surplus needed");
    // The figure carries a no-break space, as everywhere in the UI.
    expect(th?.getAttribute("title")?.replace(/\s/g, " ")).toBe(
      "The surplus it takes to start the load: power + 250 W margin \u2212 tolerated import.",
    );
    expect(screen.queryByText(/Surplus needed = /)).toBeNull();
  });

  it("drops the columns by tier so a phone never scrolls sideways", () => {
    seed({
      loads: [load({ equipmentId: "pump", equipmentName: "Pompe", watts: 600, needW: 700 })],
    });
    render(<ArbitrationSurface />);

    const header = (label: string) =>
      screen.getAllByRole("columnheader").find((th) => th.textContent === label);
    // Below 640 px: equipment, state and gap only — the three that answer
    // "who has the surplus, and what blocks the next one".
    expect(header("Equipment")?.className).not.toContain("hidden");
    expect(header("State")?.className).not.toContain("hidden");
    expect(header("Short by")?.className).not.toContain("hidden");
    expect(header("Surplus needed")?.className).toContain("hidden sm:table-cell");
    expect(header("Power")?.className).toContain("hidden lg:table-cell");
    // Spec 197 — every header says what it means on hover.
    for (const th of screen.getAllByRole("columnheader")) {
      expect(th.getAttribute("title"), th.textContent ?? "").toBeTruthy();
    }
  });

  it("names a claim whose surplus is already covered as the one about to switch", () => {
    // The seconds before something happens are exactly when the panel should
    // speak; excluding a covered claim left it blank right then.
    seed({
      availableSurplusW: 2500,
      loads: [
        load({
          equipmentId: "pacp",
          equipmentName: "PAC Piscine",
          state: "pending",
          watts: 1800,
          needW: 1850,
          shortfallW: 0,
          reasonWaiting: "insufficient-surplus:2500",
        }),
      ],
    });
    render(<ArbitrationSurface />);

    expect(screen.getByText("Next to switch")).toBeTruthy();
    expect(screen.getByText("Need covered, start being confirmed")).toBeTruthy();
  });

  it("renders no context panel when no load is waiting", () => {
    // #1162 — the next-up block is all it holds; without one it would be a
    // rule over an empty strip.
    seed({
      availableSurplusW: 1200,
      loads: [load({ equipmentId: "pump", equipmentName: "Pompe", watts: 600, needW: 700 })],
    });
    const { container } = render(<ArbitrationSurface />);

    expect(container.querySelector("aside")).toBeNull();
  });

  it("lets the gap words wrap rather than push the card sideways", () => {
    // "outside arbitration" under `whitespace-nowrap` overflows a 375 px card,
    // which is the one thing the phone tier promises not to do.
    seed({
      loads: [
        load({ equipmentId: "boiler", equipmentName: "Ballon", state: "unmanaged", watts: 800 }),
      ],
    });
    render(<ArbitrationSurface />);

    const cell = screen.getByText("outside arbitration").closest("td");
    // #1518 — at every width. Spec 197 held it on one line from 1024 px, since
    // a wrap doubled the row; the need cell takes two lines there now, and a
    // sideways scroll hid the last column.
    expect(cell?.className).not.toContain("whitespace-nowrap");
  });

  it("hides the context panel at night, where the dormant line already explains", () => {
    seed({
      dormant: true,
      availableSurplusW: 0,
      loads: [load({ equipmentId: "pump", equipmentName: "Pompe", watts: 600, needW: 700 })],
    });
    render(<ArbitrationSurface />);

    expect(screen.queryByText("Next to switch")).toBeNull();
    expect(screen.getAllByText("not requested")).toHaveLength(1);
  });

  it("counts down a covered claim's engage hold, with its progress, and does not repeat it aside (#1262)", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-15T12:00:00Z"));
      seed({
        availableSurplusW: 2500,
        engageHoldS: 300,
        loads: [
          load({
            equipmentId: "washer",
            equipmentName: "Lave-linge",
            state: "pending",
            watts: 2000,
            needW: 2100,
            shortfallW: 0,
            reasonWaiting: "insufficient-surplus:2500",
            engageAtIso: "2026-11-15T12:03:20Z", // 200 s left of 300
          }),
        ],
      });
      const { container } = render(<ArbitrationSurface />);

      expect(screen.getByText("3:20")).toBeTruthy();
      expect(screen.queryByText("confirming")).toBeNull();
      const bar = container.querySelector<HTMLElement>("td span.bg-warning");
      expect(parseFloat(bar?.style.width ?? "")).toBeCloseTo(33.33, 1); // 100 s of 300
      // The aside names the load without repeating the time.
      expect(screen.getByText("Need covered, hold in progress")).toBeTruthy();
      expect(screen.getAllByText("3:20")).toHaveLength(1);

      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(screen.getByText("3:15")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
