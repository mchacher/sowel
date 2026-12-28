/**
 * Spec 258: a home without a battery, and the UPS panel, keep the three-node
 * diagram exactly as it was. The files in `__fixtures__` were recorded on the
 * code from before the fourth node: re-record them (`vitest -u`) only for a
 * change meant for the three-node diagram itself.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test-utils";
import type { DataBindingWithValue, EquipmentWithDetails } from "../../types";
import { useEquipments } from "../../store/useEquipments";
import { LiveEnergyPage } from "../energy/LiveEnergyPage";
import { UpsPanel } from "../equipments/UpsPanel";

vi.mock("../../hooks/useWsSubscription", () => ({ useWsSubscription: () => {} }));

const eq = (id: string, type: string, power: number) =>
  ({
    id,
    name: id,
    type,
    zoneId: "z",
    enabled: true,
    status: "online",
    dataBindings: [{ id: `${id}-p`, alias: "power", category: "power", value: power }],
    orderBindings: [],
  }) as unknown as EquipmentWithDetails;

/** One tag per line, so a difference reads. */
const markup = (el: Element) => el.outerHTML.replaceAll("><", ">\n<") + "\n";
const diagram = () => markup(screen.getByRole("img", { name: /./ }));

describe("three-node markup", () => {
  beforeEach(() => useEquipments.setState({ fetchEquipments: async () => {} } as never));

  it.each([
    ["import", 1010, 480],
    ["export", -1500, 2000],
    ["self", 3, 900],
    // An inverter on standby reads a few watts below zero.
    ["night", 500, -3],
  ])("Live without a battery: %s", async (name, grid, solar) => {
    useEquipments.setState({
      equipments: [
        eq("grid", "main_energy_meter", grid),
        eq("pv", "energy_production_meter", solar),
      ],
    } as never);
    render(<LiveEnergyPage />, { wrapper: MemoryRouter });
    await expect(diagram()).toMatchFileSnapshot(`./__fixtures__/live-${name}.html.snap`);
  });

  it.each([
    ["mains", "online", true],
    ["battery", "on_battery", false],
  ])("UPS panel: %s", async (name, status, charging) => {
    const bindings = Object.entries({
      status: ["ups_status", status],
      battery: ["battery", 64],
      battery_runtime: ["battery_runtime", 1500],
      load: ["ups_load", 11],
      input_voltage: ["voltage", 237],
      estimated_power: ["generic", 57],
      charging: ["generic", charging],
    }).map(([alias, [category, value]]) => ({ id: alias, alias, category, value }));
    render(<UpsPanel dataBindings={bindings as unknown as DataBindingWithValue[]} />);
    await expect(diagram()).toMatchFileSnapshot(`./__fixtures__/ups-${name}.html.snap`);
  });
});
