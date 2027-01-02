/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import type { ZoneAggregatedData, ZoneWithChildren } from "../../types";
import { ZoneHeroLead } from "./ZoneHeroLead";
import "../../i18n";

const zone = { id: "z", name: "Salon", children: [] } as unknown as ZoneWithChildren;
const shutters = (open: number, total: number, position: number | null) =>
  ({
    lightsTotal: 0,
    shuttersOpen: open,
    shuttersTotal: total,
    averageShutterPosition: position,
  }) as ZoneAggregatedData;

describe("ZoneHeroLead", () => {
  it("says what the shutters are when their position is known", () => {
    const { container } = render(<ZoneHeroLead zone={zone} aggData={shutters(0, 1, 0)} />);
    expect(container.textContent).toMatch(/closed|fermé/i);
  });

  it("claims nothing about shutters that do not say where they are (#1768)", () => {
    const { container } = render(<ZoneHeroLead zone={zone} aggData={shutters(1, 1, null)} />);
    expect(container.textContent).toBe("");
  });
});
