import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test-utils";
import i18n from "../../i18n";
import { EquipmentWidget } from "./EquipmentWidget";
import { MobileWidgetCard } from "./MobileWidgetCard";
import { getMobileClickAction } from "./mobile-click-action";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";

// The computer's tile, the phone's and its tap show and switch the same channel
// of a water heater, whatever was bound or removed by hand.

const reading = (alias: string, category: string, value: unknown) => ({
  id: alias,
  alias,
  key: alias,
  deviceId: "relay",
  category,
  type: "boolean",
  value,
});
const order = (alias: string, category?: string) => ({
  id: alias,
  alias,
  key: alias,
  deviceId: "relay",
  category,
  type: "boolean",
});

const MAINS_ON = reading("state", "on_off_state", true);
const SOLAR_ON = reading("solar_state", "solar_state", true);
const MAINS = order("state", "toggle_power");
const SOLAR = order("solar", "solar_toggle");

const widget = { id: "w", type: "equipment", equipmentId: "eq" } as unknown as DashboardWidget;

describe("a water heater's channel", () => {
  it.each([
    ["mains order, mains on", [MAINS_ON], [MAINS], "On", "state", "OFF"],
    ["solar order alone, solar on", [SOLAR_ON], [SOLAR], "On", "solar", "OFF"],
    ["solar order, but only the mains reading", [MAINS_ON], [SOLAR], "Off", "solar", "ON"],
    ["mains order, but only the solar reading", [SOLAR_ON], [MAINS], "Off", "state", "ON"],
    ["both channels, only solar on", [SOLAR_ON], [SOLAR, MAINS], "Off", "state", "ON"],
    ["no order, solar on", [SOLAR_ON], [], "On", undefined, undefined],
    [
      "solar order beside a setting of the relay",
      [SOLAR_ON],
      [order("child_lock"), SOLAR],
      "On",
      "solar",
      "OFF",
    ],
    ["a reading that says 1", [reading("state", "on_off_state", 1)], [MAINS], "On", "state", "OFF"],
    [
      "bound before the categories, under the device's name",
      [reading("relay1", "generic", true)],
      [order("relay1")],
      "On",
      "relay1",
      false,
    ],
  ])("%s", (_case, dataBindings, orderBindings, shown, alias, value) => {
    const equipment = {
      id: "eq",
      name: "Tank",
      zoneId: "z",
      type: "water_heater",
      enabled: true,
      status: "online",
      dataBindings,
      orderBindings,
    } as unknown as EquipmentWithDetails;
    const send = vi.fn().mockResolvedValue(undefined);

    const tile = render(
      <MemoryRouter>
        <EquipmentWidget widget={widget} equipment={equipment} onExecuteOrder={send} />
      </MemoryRouter>,
    );
    expect(screen.getByText(shown)).toBeTruthy();
    tile.unmount();

    render(<MobileWidgetCard widget={widget} equipment={equipment} />);
    expect(screen.getByText(shown)).toBeTruthy();

    getMobileClickAction(widget, equipment, i18n.t.bind(i18n), send)?.run();
    expect(send.mock.calls).toEqual(alias === undefined ? [] : [["eq", alias, value]]);
  });
});
