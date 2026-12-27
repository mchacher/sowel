import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { MemoryRouter } from "react-router-dom";
import i18n from "../../i18n";
import { render, screen } from "../../test-utils";
import { BilanPage } from "./BilanPage";
import { localDateStr } from "../../lib/local-date";
import { useEnergy } from "../../store/useEnergy";
import * as api from "../../api";
import type { EnergyBilanResponse } from "../../types";

// Spec 205 — the fixed fee block of the bill card, shown only with a fee.

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getEnergyBilan: vi.fn(),
}));

// Recharts draws nothing in jsdom; the navigation has its own tests.
vi.mock("./BilanChart", () => ({ BilanChart: () => null }));
vi.mock("./EnergyMobileNav", () => ({ EnergyMobileNav: () => null }));
vi.mock("./PeriodSelector", () => ({ PeriodSelector: () => null }));

const mockedBilan = vi.mocked(api.getEnergyBilan);

function response(over: Partial<EnergyBilanResponse> = {}): EnergyBilanResponse {
  return {
    period: "month",
    from: "2026-09-30T22:00:00.000Z",
    to: "2026-10-31T23:00:00.000Z",
    resolution: "1d",
    tariffConfigured: true,
    prices: { hp: 0.2142, hc: 0.1589 },
    hasProduction: false,
    bill: { total: 136.86, hp: 95.57, hc: 41.29 },
    avoided: 0,
    selfConsumedWh: 0,
    points: [],
    comparison: {
      kind: "month",
      projectedBill: null,
      previousYearBill: 199.83,
      projectedGridWh: null,
      previousYearGridWh: 1_036_000,
      comparable: true,
    },
    usage: [],
    arbiter: { enabled: false, since: null, measured: "none", solarWh: 0, avoided: 0, loads: [] },
    fee: null,
    priceSpans: [
      {
        from: "2026-10-01",
        to: "2026-10-31",
        hp: 0.2142,
        hc: 0.1589,
        fixedFeeYear: 239.84,
        kva: 9,
      },
    ],
    energy: { gridHpWh: 446_000, gridHcWh: 260_000, solarWh: 0, consumedWh: 706_000 },
    ...over,
  };
}

/** Normalise the narrow spaces Intl puts in French numbers. */
const n = (s: string | null) => (s ?? "").replace(/[\u202f\u00a0]/g, " ");

async function renderPage(data: EnergyBilanResponse) {
  mockedBilan.mockResolvedValue(data);
  const view = render(
    <MemoryRouter initialEntries={["/energy/bilan"]}>
      <BilanPage />
    </MemoryRouter>,
  );
  await screen.findByText(/Facture/);
  return view;
}

describe("BilanPage fee block (spec 205)", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("fr");
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useEnergy.setState({ period: "month", date: "2026-10-15" });
  });

  it("shows no fee block and no total without a fee", async () => {
    await renderPage(response());
    expect(screen.queryByTestId("bilan-fee")).toBeNull();
    expect(screen.queryByText("Total avec l'abonnement")).toBeNull();
    expect(screen.queryByText("Comparaison sur la consommation seule.")).toBeNull();
  });

  it("shows the fee, the total and the comparison caption with a fee", async () => {
    await renderPage(response({ fee: { total: 20.3836, days: 31, daysWithoutFee: 0, kva: 9 } }));
    expect(screen.getByTestId("bilan-fee")).toBeTruthy();
    expect(screen.getByText("Abonnement 9 kVA")).toBeTruthy();
    expect(screen.getByText("Total avec l'abonnement")).toBeTruthy();
    expect(screen.getByText("Comparaison sur la consommation seule.")).toBeTruthy();
    // The headline stays the consumption cost.
    expect(screen.getAllByText(/136,86/).length).toBeGreaterThan(0);
    expect(screen.getByText(/157,24/)).toBeTruthy();
  });
});

describe("BilanPage kWh column (spec 207)", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("fr");
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useEnergy.setState({ period: "month", date: "2026-10-15" });
  });

  const solar = {
    hasProduction: true,
    avoided: 41.76,
    selfConsumedWh: 214_000,
    energy: { gridHpWh: 446_000, gridHcWh: 260_000, solarWh: 214_000, consumedWh: 920_000 },
  };

  it("shows a two-part bar and no solar wording without production", async () => {
    await renderPage(response());
    const column = screen.getByTestId("bilan-energy");
    expect(column.textContent).toContain("Électricité consommée en octobre");
    expect(screen.getByTestId("bilan-energy-hp")).toBeTruthy();
    expect(screen.getByTestId("bilan-energy-hc")).toBeTruthy();
    expect(screen.queryByTestId("bilan-energy-solar")).toBeNull();
    expect(n(column.textContent)).toContain("706 kWh achetés au réseau.");
    expect(column.textContent).not.toMatch(/solaire|sur place/i);
    expect(screen.queryByText(/Sans panneaux/)).toBeNull();
  });

  it("shows the three parts, the sentence and the kWh comparison", async () => {
    await renderPage(
      response({ ...solar, fee: { total: 20.37, days: 31, daysWithoutFee: 0, kva: 9 } }),
    );
    const column = n(screen.getByTestId("bilan-energy").textContent);
    expect(screen.getByTestId("bilan-energy-solar")).toBeTruthy();
    expect(column).toContain("920 kWh");
    expect(column).toContain(
      "706 kWh achetés au réseau, 214 kWh produits et consommés sur place (23 %).",
    );
    expect(column).toContain("Octobre 2025 : 1 036 kWh achetés (−32 %).");
    expect(column).not.toContain("Prix moyen");
  });

  it("mirrors the kWh column in euros: bar, parts, then the average price", async () => {
    await renderPage(
      response({ ...solar, fee: { total: 20.37, days: 31, daysWithoutFee: 0, kva: 9 } }),
    );
    const bill = n(screen.getByTestId("bilan-bill").textContent);
    expect(screen.getByTestId("bilan-bill-hp")).toBeTruthy();
    expect(screen.getByTestId("bilan-bill-hc")).toBeTruthy();
    expect(bill).toContain("H. pleines");
    expect(bill).toContain("H. creuses");
    expect(bill).toContain("Prix moyen payé : 0,194 €/kWh, 0,223 €/kWh avec l'abonnement.");
    expect(screen.getByText(/Octobre 2025 : 199,83/)).toBeTruthy();
  });

  it("puts each piece on the same card row on both sides", async () => {
    await renderPage(
      response({ ...solar, fee: { total: 20.37, days: 31, daysWithoutFee: 0, kva: 9 } }),
    );
    const rows = (testId: string) =>
      [...screen.getByTestId(testId).children].map(
        (el) => /lg:row-start-(\d)/.exec(el.className)?.[1] ?? "none",
      );
    // Label, figure, bar, parts, sentence, [subscription], comparison.
    expect(rows("bilan-bill")).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(rows("bilan-energy")).toEqual(["1", "2", "3", "4", "5", "7"]);
  });

  it("puts the bill without panels in the solar tile", async () => {
    await renderPage(response(solar));
    expect(n(screen.getByText(/Sans panneaux, la facture/).textContent)).toBe(
      "Sans panneaux, la facture aurait été de 178,62 €.",
    );
    expect(screen.queryByText(/produits et consommés sur place$/)).toBeNull();
  });
});

describe("BilanPage with a home battery (spec 258)", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("fr");
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useEnergy.setState({ period: "month", date: "2026-10-15" });
  });

  const energy = {
    gridHpWh: 4000,
    gridHcWh: 8000,
    solarWh: 2000,
    batteryWh: 6000,
    batteryFromGridWh: 7000,
    batteryFromGridHpWh: 1000,
    batteryFromGridHcWh: 6000,
    consumedWh: 13_000,
  };
  const usage = [{ id: "a", name: "Four", colorIndex: 0, wh: 5000, paid: 0.6, avoided: 0.4 }];
  const house = {
    hasProduction: true,
    bill: { total: 2, hp: 0.8, hc: 1.2 },
    avoided: 0.4,
    batteryAvoided: 0.3,
    batteryToHouseWh: 6000,
    energy,
    usage,
  };
  const tile = () => n(screen.getByTestId("bilan-battery").textContent);

  it("shows nothing of it without its figures", async () => {
    await renderPage(response({ hasProduction: true, usage }));
    expect(screen.queryByTestId("bilan-battery")).toBeNull();
    expect(screen.queryByTestId("bilan-energy-battery")).toBeNull();
    expect(screen.getByText("Évité (solaire)")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/batterie/i);
  });

  it("gives the saving a tile, with what the battery gave and what charged it", async () => {
    await renderPage(response(house));
    expect(tile()).toBe(
      "Économie batterie0,30 €6 kWh rendus à la maison7 kWh achetés pour la charger",
    );
    expect(screen.getByTestId("bilan-energy-battery")).toBeTruthy();
    // 2 € paid, 0,40 € from the sun, 0,30 € from the battery.
    expect(n(document.body.textContent)).toContain(
      "Sans panneaux ni batterie, la facture aurait été de 2,70 €.",
    );
    expect(screen.getByText("Évité (solaire, batterie)")).toBeTruthy();
    const said = n(document.body.textContent);
    expect(said).toContain("Ce qui a été acheté pour charger la batterie");
    expect(said).toContain("Économie batterie = les kWh qu'elle a rendus à la maison");
  });

  it("says a loss when charging cost more than it saved", async () => {
    await renderPage(response({ ...house, batteryAvoided: -1.05 }));
    expect(tile()).toContain("−1,05 €");
    expect(tile()).toContain("Sa charge a coûté plus que ce qu'elle a évité.");
    expect(n(document.body.textContent)).toContain("la facture aurait été de 1,35 €.");
  });

  it.each([
    ["today", "day", localDateStr(), true],
    ["a day that is over", "day", "2026-10-15", false],
    ["a running month", "month", localDateStr(), false],
  ] as const)("says it is for later on %s", async (_name, period, date, later) => {
    useEnergy.setState({ period, date });
    await renderPage(response({ ...house, period, batteryAvoided: -1.05 }));
    expect(/Chargée pour plus tard/.test(tile())).toBe(later);
    expect(/a coûté plus que/.test(tile())).toBe(!later);
  });

  it("explains the two colours of By usage, under its title", async () => {
    const { unmount } = await renderPage(response(house));
    expect(screen.getByText("Évité, soleil et batterie ensemble")).toBeTruthy();
    expect(n(document.body.textContent)).toContain("Évité = kWh du soleil ou de la batterie");
    unmount();
    await renderPage(response({ hasProduction: true, usage }));
    expect(screen.queryByText("Évité, soleil et batterie ensemble")).toBeNull();
    expect(n(document.body.textContent)).toContain("Évité = kWh solaires consommés sur place");
  });

  it("keeps the violet off its neighbours in the kWh bar, and only there", async () => {
    await renderPage(response(house));
    const bar = (id: string) => screen.getByTestId(id).parentElement!.className;
    expect(bar("bilan-energy-battery")).toContain("gap-0.5");
    expect(bar("bilan-bill-hp")).not.toContain("gap-0.5");
  });

  it("without panels, the tile and the avoided column are the battery's", async () => {
    await renderPage(
      response({
        ...house,
        hasProduction: false,
        avoided: 0,
        energy: { ...energy, solarWh: 0, consumedWh: 11_000 },
      }),
    );
    expect(tile()).toContain("0,30 €");
    expect(screen.queryByText("Économie solaire")).toBeNull();
    expect(screen.getByText("Évité (batterie)")).toBeTruthy();
    expect(screen.queryByTestId("bilan-energy-solar")).toBeNull();
    // Table and phone list: the avoided part of each bar is the battery's.
    const bars = [...document.querySelectorAll<HTMLElement>("table div, ul div")].map(
      (el) => el.style.backgroundColor,
    );
    expect(bars.filter((c) => c === "var(--color-energy-battery)")).toHaveLength(2);
    expect(bars).not.toContain("var(--color-solar-auto)");
  });

  it("the kWh bar is what the house used, the € one is the bill", async () => {
    await renderPage(response(house));
    const widths = (id: string) =>
      ["hp", "hc", "battery", "solar"].map((k) =>
        Math.round(parseFloat(screen.queryByTestId(`${id}-${k}`)?.style.width ?? "0")),
      );
    // 3 + 2 + 6 + 2 of 13 kWh; 0.80 € and 1.20 € of 2 €.
    expect(widths("bilan-energy")).toEqual([23, 15, 46, 15]);
    expect(widths("bilan-bill")).toEqual([40, 60, 0, 0]);
    expect(n(document.body.textContent)).toContain(
      "12 kWh achetés au réseau, dont 7 kWh pour charger la batterie",
    );
  });
});
