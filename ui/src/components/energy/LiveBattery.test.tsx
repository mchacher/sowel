/** Spec 258 (FR8): the Live page of a house with a home battery. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, within } from "../../test-utils";
import type { EquipmentWithDetails } from "../../types";
import { useEquipments } from "../../store/useEquipments";
import { LiveEnergyPage } from "./LiveEnergyPage";

vi.mock("../../hooks/useWsSubscription", () => ({ useWsSubscription: () => {} }));

const at = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();

function eq(id: string, type: string, points: [string, string, number][], ageMs = 5_000) {
  return {
    id,
    name: id,
    type,
    zoneId: "z",
    enabled: true,
    status: "online",
    dataBindings: points.map(([alias, category, value]) => ({
      id: `${id}-${alias}`,
      alias,
      category,
      value,
      lastUpdated: at(ageMs),
      lastChanged: at(ageMs),
    })),
    orderBindings: [],
  } as unknown as EquipmentWithDetails;
}
const grid = (w: number) => eq("grid", "main_energy_meter", [["power", "power", w]]);
const sun = (w: number) => eq("pv", "energy_production_meter", [["power", "power", w]]);
const load = (id: string, w: number) => eq(id, "energy_meter", [["power", "power", w]]);
const battery = (w: number, level: number | null = 64, ageMs?: number) =>
  eq(
    "bat",
    "home_battery",
    [
      ["battery_power", "battery_power", w],
      ...(level === null
        ? []
        : [["battery_level", "battery_level", level] as [string, string, number]]),
    ],
    ageMs,
  );

function live(...equipments: EquipmentWithDetails[]) {
  useEquipments.setState({ equipments, fetchEquipments: async () => {} } as never);
  return render(<LiveEnergyPage />, { wrapper: MemoryRouter });
}
const lit = () =>
  screen
    .queryAllByTestId("flow-ribbon")
    .map((r) => (r.parentElement as HTMLElement).dataset.edge)
    .sort();
const node = (slot: string) => document.querySelector(`[data-slot="${slot}"]`) as HTMLElement;
const headline = () => screen.getByTestId("flow-headline").textContent!.replace(/\s/g, " ");
const spoken = () => screen.getByRole("img", { name: /^Consumption/ }).getAttribute("aria-label");

describe("Live with a home battery", () => {
  beforeEach(() => useEquipments.setState({ equipments: [] } as never));

  it("draws the fourth node only when the house has an enabled battery", () => {
    const { unmount } = live(grid(500), sun(0));
    expect(node("bottom")).toBeNull();
    unmount();
    live(grid(500), sun(0), { ...battery(0), enabled: false });
    expect(node("bottom")).toBeNull();
  });

  it("charging on the sun: three routes out of the panels, in words and figures", () => {
    live(grid(-780), sun(4215), battery(1900));
    expect(lit()).toEqual(["rightToBottom", "rightToFocal", "rightToLeft"]);
    expect(node("bottom").textContent).toMatch(/Battery1\.9\s?kWcharging, 64\s?%/);
    expect(headline()).toContain("The house consumes 1.5 kW and the battery charges at 1.9 kW");
    expect(spoken()).toMatch(
      /^Consumption 1\.5.kW: 100% from solar\. Grid: export 780.W\. Solar production 4\.2.kW: 36% to the house, 45% to the battery, 19% to the grid\. Battery: charging, 1\.9.kW, level 64%\.$/,
    );
  });

  it("evening on three sources: grid, battery, sun, in that order", () => {
    live(grid(910), sun(720), battery(-800, 70));
    expect(lit()).toEqual(["bottomToFocal", "leftToFocal", "rightToFocal"]);
    const bar = within(node("focal")).getByTestId("flow-share-bar");
    expect(
      [...bar.querySelectorAll<HTMLElement>("[data-share]")].map((s) => s.style.background),
    ).toEqual([
      "var(--color-energy-grid)",
      "var(--color-energy-battery)",
      "var(--color-solar-auto)",
    ]);
    expect(bar.textContent).toBe("37%33%30%");
    expect(headline()).toContain("The sun covers 30% of the 2.4 kW consumed, the battery 33%");
    expect(spoken()).toContain("37% from the grid, 33% from the battery, 30% from solar");
  });

  it("fades at rest like the panels, except its level; never while it works or is silent", () => {
    const faded = () => within(node("bottom")).getByTestId("flow-node-icon").className;
    const { unmount } = live(grid(760), sun(0), battery(0, 25));
    expect(faded()).toContain("opacity-40");
    expect(node("bottom").textContent).toMatch(/at rest, 25\s?%/);
    expect(
      within(node("bottom"))
        .getByText(/^25\s?%$/)
        .closest(".opacity-40"),
    ).toBeNull();
    unmount();
    const working = live(grid(760), sun(0), battery(-900, 25));
    expect(faded()).not.toContain("opacity-40");
    working.unmount();
    live(grid(760), sun(0), battery(0, 25, 25 * 60_000));
    expect(faded()).not.toContain("opacity-40");
  });

  it("night on the battery: self-powered, and the sentence says by what", () => {
    live(grid(12), sun(0), battery(-640));
    expect(lit()).toEqual(["bottomToFocal"]);
    expect(headline()).toContain("Self-powered");
    expect(headline()).toContain("The battery covers 100% of the 650 W consumed");
    expect(screen.getByTestId("flow-headline-dot").style.background).toBe(
      "var(--color-energy-battery)",
    );
    // 12 W is the battery's regulation, not an import.
    expect(within(node("left")).queryByText("import")).toBeNull();
    expect(spoken()).toContain("Grid: no import, no export.");
  });

  it("night charge from the grid: two routes out of the grid", () => {
    live(grid(2165), sun(0), battery(1800, 38));
    expect(lit()).toEqual(["leftToBottom", "leftToFocal"]);
    expect(headline()).toContain("The house consumes 365 W and the battery charges at 1.8 kW");
  });

  it("a battery exporting at night: from the battery to the grid, never from the sun", () => {
    live(grid(-1200), sun(0), battery(-2000));
    expect(lit()).toEqual(["bottomToFocal", "bottomToLeft"]);
    expect(headline()).toContain("The battery covers 100% of the 800 W consumed");
    expect(within(node("right")).queryByTestId("flow-share-bar")).toBeNull();
  });

  it("without panels: same diagram, production greyed out, nothing said about the sun", () => {
    live(grid(410), battery(0, 10));
    expect(node("bottom")).toBeTruthy();
    expect(within(node("right")).getByTestId("flow-node-icon").className).toContain("opacity-40");
    expect(headline()).toBe("Grid import410W");
  });

  it("shows no level, and no bar, when the battery does not report one", () => {
    live(grid(0), sun(0), battery(-500, null));
    expect(within(node("bottom")).queryByTestId("flow-share-bar")).toBeNull();
    expect(node("bottom").textContent).toMatch(/discharging$/);
  });

  it("breaks down what the house uses, the charge left out", () => {
    live(grid(-780), sun(4215), battery(1900), load("a", 500));
    // 4215 − 780 − 1900 = 1535 W, not the 3435 W of grid + sun.
    const donut = screen.getByRole("img", { name: /^1\.5\skW, a 33%/ });
    expect(donut.textContent).toContain("1.5");
  });

  it("paints no sub-meter in violet beside a battery", () => {
    const loads = ["a", "b", "c", "d"].map((id) => load(id, 300));
    const violet = /background: var\(--color-series-4\)/;
    const { container, unmount } = live(grid(2000), sun(0), ...loads);
    expect(container.innerHTML).toMatch(violet);
    unmount();
    expect(live(grid(2000), sun(0), battery(0), ...loads).container.innerHTML).not.toMatch(violet);
  });

  const offline = (b: EquipmentWithDetails) =>
    ({ ...b, status: "offline", statusReason: { offlineSince: at(20 * 60_000) } }) as never;

  it.each([
    ["silent", (w: number) => battery(w, 64, 25 * 60_000), /^Battery: no reading/],
    ["offline", (w: number) => offline(battery(w)), /^Battery: no connection/],
  ])("a %s battery takes no part in the figures", (_name, make, banner) => {
    live(grid(900), sun(300), make(-640), load("a", 600));
    expect(lit()).toEqual(["leftToFocal", "rightToFocal"]);
    // Neither 900 + 300 W, nor the 1840 W with a discharge nobody confirms.
    expect(node("focal").textContent).toMatch(/^Consumption–$/);
    // The breakdown has no whole to share.
    expect(screen.getByRole("img", { name: /^No battery reading, a 600\sW$/ })).toBeTruthy();
    expect(headline()).toBe(
      "Grid import900WNo reading from the battery: the house's consumption is unknown.",
    );
    expect(within(node("focal")).queryByTestId("flow-share-bar")).toBeNull();
    expect(spoken()).toMatch(/^Consumption –\. Grid: import 900.W\. Solar production 300.W\./);
    expect(node("bottom").textContent).toMatch(/^Battery–.*ago, 64%$/);
    expect(within(node("bottom")).getByTestId("flow-share-bar")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(banner);
    expect(spoken()).toMatch(/Battery: no reading, last reading .*ago, level 64%\.$/);
    expect(spoken()).not.toMatch(/from the battery|640|discharging/);
  });

  it("a silent battery that exports at night does not pass for the sun", () => {
    live(grid(-1200), sun(0), battery(-2000, 64, 25 * 60_000));
    expect(lit()).toEqual([]);
    expect(headline()).toBe(
      "Grid export1.2kWNo reading from the battery: the house's consumption is unknown.",
    );
  });

  it("a silent battery in a balanced house: no self-powered, no share, only what is known", () => {
    live(grid(12), sun(185), battery(-1140, 81, 25 * 60_000));
    expect(headline()).toBe(
      "No battery reading–No reading from the battery: the house's consumption is unknown.",
    );
    expect(screen.getByRole("img", { name: /^Consumption/ }).textContent).not.toMatch(
      /Self-powered|covers|100%/,
    );
    expect(spoken()).toMatch(
      /^Consumption –\. Grid: no import, no export\. Solar production 185.W\. Battery: no reading, last reading 25 min ago, level 81%\.$/,
    );
  });

  it("a silent battery on a sunny export: the production is not split either", () => {
    live(grid(-500), sun(2000), battery(900, 64, 25 * 60_000));
    expect(headline()).toBe(
      "Grid export500WNo reading from the battery: the house's consumption is unknown.",
    );
    expect(within(node("right")).queryByTestId("flow-share-bar")).toBeNull();
    expect(spoken()).not.toMatch(/from solar|to the house/);
  });

  it("a small import that feeds the house is shown everywhere, whatever its size", () => {
    live(grid(30), sun(0), battery(0, 10));
    expect(headline()).toContain("Grid import30W");
    expect(lit()).toEqual(["leftToFocal"]);
    expect(within(node("left")).getByText("import")).toBeTruthy();
    expect(spoken()).toMatch(/^Consumption 30.W: 100% from the grid\. Grid: import 30.W\./);
  });

  it("under 50 W, the headline, the diagram and the spoken sentence agree", () => {
    for (const [g, s, b, word] of [
      [30, 900, 0, null],
      [-30, 900, 0, null],
      [40, 0, -640, null],
      [45, 6, 0, "import"],
      [-30, 0, 0, "export"],
      [-30, 0, -33, "export"],
    ] as const) {
      const { unmount } = live(grid(g), sun(s), battery(b));
      const label = `${g} ${s} ${b}`;
      expect(headline(), label).toMatch(
        word === null ? /^Self-powered/ : new RegExp(`^Grid ${word}${Math.abs(g)}W`),
      );
      const shown = ["import", "export"].find((w) => within(node("left")).queryByText(w));
      expect(shown ?? null, label).toBe(word);
      expect(spoken(), label).toContain(
        word === null ? "Grid: no import, no export." : `Grid: ${word} ${Math.abs(g)}`,
      );
      unmount();
    }
  });

  it("names a battery that reports no power: its level, or that it says nothing", () => {
    const mute = (level: number | null) => {
      const b = battery(0, level);
      b.dataBindings[0].value = null;
      return b;
    };
    const { unmount } = live(grid(500), sun(0), mute(64));
    expect(spoken()).toMatch(/Battery: no reading, level 64%\.$/);
    expect(node("bottom").textContent).toBe("Battery–64%");
    unmount();
    live(grid(500), sun(0), mute(null));
    expect(spoken()).toMatch(/Battery: no reading\.$/);
  });

  it("does not say a battery stopped reporting when it never did", () => {
    const b = battery(0, null);
    Object.assign(b.dataBindings[0], { value: null, lastUpdated: null });
    live(grid(500), sun(0), b);
    expect(headline()).toContain("No reading from the battery yet:");
  });

  it("without a grid nor a sun reading, the house is unknown everywhere", () => {
    const nothing = (e: EquipmentWithDetails) => {
      e.dataBindings[0].value = null;
      return e;
    };
    live(nothing(grid(0)), nothing(sun(0)), battery(-640));
    expect(lit()).toEqual([]);
    expect(node("focal").textContent).toContain("–");
    expect(within(node("focal")).queryByTestId("flow-share-bar")).toBeNull();
    expect(headline()).toMatch(/^Consumption–/);
    expect(spoken()).toMatch(/^Consumption –\. Battery: discharging, 640.W, level 64%\.$/);
    expect(node("bottom").textContent).toContain("640");
  });

  it.each([
    ["contradicted", /Battery: reading ignored/, "The meters contradict the battery"],
    ["deviceOffline", /Battery: no connection/, "No reading from the battery"],
  ] as const)("leaves a %s power out of the house, and says why", (flag, banner, sentence) => {
    const bat = battery(1900);
    bat.dataBindings[0][flag] = true;
    live(grid(2500), sun(0), bat);
    expect(node("focal").textContent).toMatch(/^Consumption–$/); // neither 2.5 kW nor 600 W
    expect(headline()).toMatch(/^Grid import2\.5kW/); // measured, whatever the battery does
    expect(node("bottom").textContent).not.toMatch(/1\.9/);
    expect(screen.getByText(banner)).toBeTruthy();
    expect(headline()).toContain(sentence);
  });

  it("shows the level of a contradicted battery without an age, which would vouch for it", () => {
    const bat = battery(1900);
    bat.dataBindings[0].contradicted = true;
    live(grid(2500), sun(0), bat);
    expect(node("bottom").textContent).toMatch(/^Battery–64\s?%$/);
  });

  const silent = {
    contradicted: () => {
      const bat = battery(1900);
      bat.dataBindings[0].contradicted = true;
      return bat;
    },
    offline: () => {
      const bat = battery(1900);
      bat.dataBindings[0].deviceOffline = true;
      return bat;
    },
    late: () => battery(1900, 64, 25 * 60_000),
  };
  it.each([
    ["contradicted", 0],
    ["contradicted", 2500],
    ["offline", 0],
    ["late", 0],
  ] as const)("a %s battery, grid at %s W: the breakdown has no whole", (state, w) => {
    live(grid(w), sun(0), silent[state](), load("Heater", 1200));
    const body = screen.getByTestId("breakdown-body");
    expect(body.textContent).toMatch(/^No battery readingHeater1\.2\s?kW$/);
    expect(within(body).getByRole("img").getAttribute("aria-label")).toMatch(
      /^No battery reading, Heater 1\.2\s?kW$/,
    );
  });

  it.each(["contradicted", "offline", "late"] as const)(
    "a house that runs on its %s battery does not read 0 W",
    (state) => {
      const { unmount } = live(grid(0), sun(0), silent[state]());
      expect(node("focal").textContent).toMatch(/^Consumption–$/);
      expect(headline()).toMatch(/^No battery reading–/);
      expect(spoken()).toMatch(/^Consumption –\. Grid: no import, no export\./);
      unmount();
      live(grid(0), sun(0), battery(0));
      expect(node("focal").textContent).toMatch(/^Consumption0\s?W$/);
    },
  );

  it("the breakdown says idle or gives shares when the total is known", () => {
    const idle = live(grid(0), sun(0), load("Heater", 0));
    expect(screen.getByTestId("breakdown-body").textContent).toContain("House idle");
    idle.unmount();
    live(grid(2400), sun(0), battery(0), load("Heater", 1200));
    expect(screen.getByTestId("breakdown-body").textContent).toMatch(/Heater1\.2\s?kW50\s?%/);
  });

  it("names the battery in the banner when it goes silent, at rest too", () => {
    const { unmount } = live(grid(12), sun(0), battery(-640, 64, 25 * 60_000));
    expect(screen.getByRole("status").textContent).toMatch(/^Battery: no reading received for 25/);
    unmount();
    const resting = live(grid(400), sun(0), battery(0, 10, 5_000));
    expect(screen.queryByRole("status")).toBeNull();
    resting.unmount();
    live(grid(400), sun(0), battery(0, 10, 9 * 3_600_000));
    expect(screen.getByRole("status").textContent).toMatch(/^Battery: no reading received/);
  });
});
