/** #1642 — the water temperature of a pool heat pump, the same on every screen. */
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test-utils";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";
import { EquipmentDetailSheet } from "../dashboard/WidgetDetailSheet";
import { EquipmentWidget } from "../dashboard/EquipmentWidget";
import { MobileWidgetCard } from "../dashboard/MobileWidgetCard";
import { CompactEquipmentCard } from "../home/CompactEquipmentCard";
import { PoolHeatPumpControl } from "./PoolHeatPumpControl";

const WIDGET = { id: "w", type: "equipment", equipmentId: "p" } as unknown as DashboardWidget;
const send = vi.fn(async () => {});

/** The probe reads 10.5 in the pipe; `shown` is what the core tells of the pool. */
const heatPump = (shown: number | null) =>
  ({
    id: "p",
    name: "Heat pump",
    zoneId: "z",
    type: "pool_heat_pump",
    enabled: true,
    status: "online",
    dataBindings: [
      { id: "t", alias: "temperature", category: "pool_water_temperature", value: 10.5 },
      { id: "m", alias: "mode", category: "appliance_state", value: "SMART" },
    ],
    orderBindings: [],
    computedData: [{ alias: "effective_water_temperature", value: shown, unit: "°C" }],
  }) as unknown as EquipmentWithDetails;

const SCREENS: Record<string, (equipment: EquipmentWithDetails) => React.ReactElement> = {
  tile: (e) => <EquipmentWidget widget={WIDGET} equipment={e} onExecuteOrder={send} />,
  "phone card": (e) => <MobileWidgetCard widget={WIDGET} equipment={e} onExecuteOrder={send} />,
  sheet: (e) => (
    <EquipmentDetailSheet widget={WIDGET} equipment={e} onExecuteOrder={send} onClose={send} />
  ),
  row: (e) => <CompactEquipmentCard equipment={e} onExecuteOrder={send} />,
  page: (e) => <PoolHeatPumpControl equipment={e} onExecuteOrder={send} />,
};

describe.each(Object.entries(SCREENS))("the %s of a pool heat pump", (_, screen) => {
  const textOf = (shown: number | null) => {
    render(<MemoryRouter>{screen(heatPump(shown))}</MemoryRouter>);
    return document.body.textContent;
  };

  it("shows the last temperature of flowing water, not the probe's", () => {
    expect(textOf(26)).toContain("26.0");
    expect(document.body.textContent).not.toContain("10.5");
  });

  it("shows no temperature once it is too old", () => {
    expect(textOf(null)).not.toMatch(/\d/);
  });
});
