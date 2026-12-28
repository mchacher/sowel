/** Spec 258: the home battery in the arbitration roster, at its rank. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "../../test-utils";
import { ArbitrationSurface } from "./ArbitrationSurface";
import { getArbiterTimeline } from "../../api";
import { useArbiter } from "../../store/useArbiter";
import { useEquipments } from "../../store/useEquipments";
import { useZones } from "../../store/useZones";
import type { ArbiterBatteryInfo, ArbiterLoadInfo, ArbiterPublicState } from "../../types";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getArbiterState: vi.fn().mockRejectedValue(new Error("no network in test")),
  getArbiterTimeline: vi.fn(),
}));

const load = (id: string, over: Partial<ArbiterLoadInfo> = {}): ArbiterLoadInfo => ({
  equipmentId: id,
  equipmentName: `The ${id}`,
  state: "idle",
  watts: 1000,
  needW: 1100,
  shortfallW: null,
  toleratedImportW: 300,
  ...over,
});
const BATTERY: ArbiterBatteryInfo = {
  equipmentId: "battery",
  name: "Zendure",
  rank: 2,
  powerW: 1840,
  level: 62,
  fresh: true,
  contradicted: false,
};
const LOADS = [load("heater"), load("pump"), load("car")];

function show(battery: ArbiterBatteryInfo | null | undefined, over: Partial<ArbiterPublicState>) {
  const state = {
    enabled: true,
    state: "active",
    availableSurplusW: 1900,
    productionDetected: true,
    loads: LOADS,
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
  } as ArbiterPublicState;
  if (battery !== undefined) state.battery = battery;
  useArbiter.setState({ state, loading: false });
  return render(<ArbitrationSurface />);
}

/** The roster's rows as text, spaces normalised. */
const table = () =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((tr) => tr.textContent!.replace(/\s/g, " "));
const batteryRow = () => table().find((r) => r.includes("Zendure"))!;

beforeEach(() => {
  vi.mocked(getArbiterTimeline).mockRejectedValue(new Error("no network in test"));
  useArbiter.setState({ state: null, loading: false });
  useEquipments.setState({ equipments: [] });
  useZones.setState({ tree: [] });
});

describe("the battery's row", () => {
  it.each([
    [1, ["1Zendure", "2The heater", "3The pump", "4The car"]],
    [2, ["1The heater", "2Zendure", "3The pump", "4The car"]],
    [4, ["1The heater", "2The pump", "3The car", "4Zendure"]],
  ])("stands at rank %i and shifts the loads below it", (rank, expected) => {
    show({ ...BATTERY, rank }, {});
    const names = table().map((r) => r.match(/^\d(Zendure|The \w+?)(?=Charging|At rest)/)?.[0]);
    expect(names).toEqual(expected);
  });

  it.each([
    [1840, "Charging, 62%", "1,840 W"],
    [-650, "Discharging, 62%", "650 W"],
    [0, "At rest, 62%", "0 W"],
    [-3, "At rest, 62%", "3 W"],
  ])("at %i W reads %s", (powerW, word, figure) => {
    show({ ...BATTERY, powerW }, {});
    const takes = powerW === 1840 ? "takes what is left" : "–";
    expect(batteryRow()).toBe(`2Zendure${word}${takes}${figure}–`);
  });

  it("takes what is left only when a load stands above it", () => {
    show({ ...BATTERY, rank: 1 }, {});
    expect(batteryRow()).toBe("1ZendureCharging, 62%–1,840 W–");
  });

  it("has no grant pill", () => {
    show(BATTERY, {});
    expect(batteryRow()).not.toMatch(/Granted|Waiting/);
  });

  it("leaves the level out when it is unknown", () => {
    show({ ...BATTERY, level: null }, {});
    expect(batteryRow()).toContain("Chargingtakes");
  });
});

describe("a silent battery", () => {
  it("shows no figure, and the card says which reading is missing", () => {
    show({ ...BATTERY, fresh: false }, { state: "degraded" });
    expect(batteryRow()).toBe("2ZendureNo reading–––");
    expect(screen.getByText("No reading from the battery: the arbiter is paused.")).toBeTruthy();
  });

  it("is said to have given nothing yet when it never reported", () => {
    show({ ...BATTERY, fresh: false, powerW: null }, { state: "degraded" });
    screen.getByText("The battery has given no reading yet: the arbiter is paused.");
  });

  it("announces no next load while it pauses the arbiter", () => {
    const loads = [load("heater", { state: "pending", shortfallW: 0, reasonWaiting: "x" })];
    const view = show({ ...BATTERY, fresh: false }, { state: "degraded", loads });
    expect(screen.queryByText("Next to switch")).toBeNull();
    expect(screen.queryByText("confirming")).toBeNull();
    view.unmount();
    // A house without a battery keeps the block, as before.
    show(null, { state: "degraded", loads });
    expect(screen.getByText("Next to switch")).toBeTruthy();
    expect(screen.getByText("confirming")).toBeTruthy();
  });

  it("is said to be contradicted, not silent, with what to compare", () => {
    show({ ...BATTERY, fresh: false, contradicted: true }, { state: "degraded" });
    expect(batteryRow()).toBe("2ZendureReading ignored–––");
    expect(
      screen.getByText(
        "The meters contradict the battery: the arbiter is paused. Compare its power with the battery's own app first.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/No reading/)).toBeNull();
  });

  it("is not blamed when the meter is the silent one", () => {
    show(BATTERY, { state: "degraded" });
    expect(screen.getByText("Meter data is stale: the arbiter is paused.")).toBeTruthy();
  });
});

describe("the words around it", () => {
  it("leaves the tolerated import out: it lowers no need with a battery", () => {
    show(BATTERY, {});
    expect(screen.queryByText(/tolerated import/)).toBeNull();
    expect(screen.getByTitle(/^The surplus it takes/).title).toBe(
      "The surplus it takes to start the load: power + 100\u00A0W margin. Below the battery, a load waits for what the battery leaves.",
    );
  });

  it("calls a deficit « no surplus », without a figure: the battery covers it", () => {
    const loads = [load("heater", { state: "pending", shortfallW: 2000, reasonWaiting: "x" })];
    const view = show({ ...BATTERY, powerW: -900 }, { availableSurplusW: -900, loads });
    expect(
      screen.getByText("No surplus: the house is running on the battery or the grid."),
    ).toBeTruthy();
    expect(screen.getByText("No surplus").textContent).toBe("No surplus");
    expect(table()[0]).toContain("no surplus");
    expect(view.container.textContent).not.toMatch(/deficit/i);
    expect(screen.queryByText("takes what is left")).toBeNull();
  });

  it.each([
    ["all of it", 1840, 1900, "1.8"],
    ["no more than the surplus, when the grid helps", 1840, 1200, "1.2"],
  ])("says how much of the surplus the battery takes: %s", (_name, powerW, surplus, kw) => {
    show({ ...BATTERY, powerW }, { availableSurplusW: surplus });
    expect(screen.getByText(/of this surplus/).textContent!.replace(/\s/g, " ")).toBe(
      `The battery takes ${kw} kW of this surplus.`,
    );
  });

  it.each([
    ["at rest", { powerW: 0 }, {}],
    ["discharging", { powerW: -500 }, {}],
    ["silent", { fresh: false }, {}],
    ["charging on the grid", {}, { availableSurplusW: -300 }],
    ["at night", {}, { dormant: true }],
  ])("a battery %s takes nothing of it", (_name, over, state) => {
    show({ ...BATTERY, ...over }, state);
    expect(screen.queryByText(/of this surplus/)).toBeNull();
    expect(screen.queryByText("takes what is left")).toBeNull();
  });

  it("is full, not at rest, from 99.5 %", () => {
    const view = show({ ...BATTERY, powerW: 0, level: 99.5 }, {});
    expect(batteryRow()).toContain("Full, 100%");
    view.unmount();
    show({ ...BATTERY, powerW: 0, level: 99.4 }, {});
    expect(batteryRow()).toContain("At rest, 99%");
  });

  it("says what the next load waits for, on its side of the battery", () => {
    const waiting = { state: "pending", shortfallW: 1000, reasonWaiting: "x" } as const;
    const view = show(BATTERY, { loads: [load("heater"), load("pump", waiting)] });
    expect(screen.getByText(/^Comes after the battery. Starts once it leaves 1,100/)).toBeTruthy();
    view.unmount();
    show(BATTERY, { loads: [load("heater", waiting), load("pump")] });
    expect(screen.getByText(/^Will start from 1,100/)).toBeTruthy();
  });
});

describe("a house without a battery", () => {
  it.each([[null], [undefined]])("keeps its ranks and its words (battery: %s)", (battery) => {
    show(battery, { availableSurplusW: -900 });
    expect(table().map((r) => r[0])).toEqual(["1", "2", "3"]);
    expect(screen.getAllByText(/^tolerated import/)).toHaveLength(3);
    expect(screen.getByText("No load can start while the house imports.")).toBeTruthy();
    expect(screen.queryByText("takes what is left")).toBeNull();
    expect(screen.getByText("Deficit").textContent!.replace(/\s/g, " ")).toBe("Deficit900 W");
  });
});

describe("the history", () => {
  /** Six hours at -900 W, ending now: the readout and the bottom label. */
  async function deficitWords(battery: ArbiterBatteryInfo | null) {
    const end = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    vi.mocked(getArbiterTimeline).mockResolvedValue({
      windowStartIso: iso(end - 6 * 3_600_000),
      windowEndIso: iso(end),
      stepMin: 15,
      loads: [{ equipmentId: "pump", name: "The pump", quarters: new Array(24).fill("idle") }],
      surplus: [1, 2, 3, 4, 5].map((h) => ({ atIso: iso(end - h * 3_600_000), availableW: -900 })),
      journal: [],
    });
    show(battery, { availableSurplusW: -900 });
    const edge = (await screen.findByText(/kW (import|deficit)$/)).textContent!;
    const lane = screen.getAllByRole("button", { name: /^The pump, / })[8]!;
    fireEvent.focus(lane);
    return [edge.replace(/.*kW /, ""), screen.queryByText("Grid import") ? "Grid import" : "none"];
  }

  it("does not call a battery discharge a grid import", async () => {
    expect(await deficitWords(BATTERY)).toEqual(["deficit", "none"]);
  });

  it("keeps saying import without a battery", async () => {
    expect(await deficitWords(null)).toEqual(["import", "Grid import"]);
  });
});
