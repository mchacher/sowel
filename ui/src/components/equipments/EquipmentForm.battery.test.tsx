/** Spec 258: a battery is created from what measures it, never without a power. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, userEvent } from "../../test-utils";
import { getDevices } from "../../api";
import { useDevices } from "../../store/useDevices";
import type { DeviceWithData } from "../../api";
import type { ZoneWithChildren } from "../../types";
import { EquipmentForm } from "./EquipmentForm";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getDevices: vi.fn(),
}));

const device = (id: string, category: string, value: number) =>
  ({
    id,
    name: id,
    status: "online",
    data: [{ id: `${id}-d`, key: "p", category, type: "number", value }],
    orders: [],
  }) as unknown as DeviceWithData;

beforeEach(async () => {
  vi.mocked(getDevices).mockResolvedValue([
    device("Grid", "power", 300),
    device("Clamp", "power", -1900),
    device("Pack", "home_battery_level", 60),
    device("Probe", "temperature", 20),
  ]);
  await useDevices.getState().fetchDevices();
});

it("takes the meter and the level, and creates only once the direction is known", async () => {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  render(
    <EquipmentForm
      title="New"
      zones={[{ id: "z", name: "Garage", children: [] } as unknown as ZoneWithChildren]}
      defaultZoneId="z"
      // Used elsewhere: it stays in the list all the same, last.
      boundDataKeysByDevice={{ Grid: new Set(["p"]) }}
      onSubmit={onSubmit}
      onClose={vi.fn()}
    />,
  );
  await userEvent.selectOptions(screen.getAllByRole("combobox")[0], "home_battery");
  await userEvent.type(screen.getByRole("textbox"), "Battery");
  await userEvent.click(screen.getByRole("button", { name: /devices/i }));

  await screen.findByText("Choose what measures the battery.");
  const create = screen.getByRole<HTMLButtonElement>("button", { name: "Create" });
  expect(create.disabled).toBe(true);
  // What knows the battery first, then the meters; the probe is not one.
  const names = (await screen.findAllByText(/^(Grid|Clamp|Pack|Probe)$/)).map((e) => e.textContent);
  expect(names).toEqual(["Pack", "Clamp", "Grid"]);
  // Only the one in use says so.
  expect(screen.getAllByText("Already used")).toHaveLength(1);
  expect(screen.getByText("Already used").parentElement?.textContent).toContain("Grid");

  await userEvent.click(screen.getByText("Pack"));
  expect(create.disabled).toBe(true);
  await userEvent.click(screen.getByText("Clamp"));
  expect(create.disabled).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: "Charging" }));
  await userEvent.click(create);
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "home_battery",
      selectedDeviceIds: ["Pack", "Clamp"],
      invertDirection: true,
    }),
  );
});

it("asks about the free channel of a clamp whose other one is the grid's", async () => {
  const point = (key: string, value: number) => ({
    id: `d-${key}`,
    key,
    category: "power",
    type: "number",
    value,
  });
  vi.mocked(getDevices).mockResolvedValue([
    {
      ...device("Clamp", "power", 0),
      data: [point("power_a", 300), point("power_b", 1900)],
    } as unknown as DeviceWithData,
  ]);
  await useDevices.getState().fetchDevices();
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  render(
    <EquipmentForm
      title="New"
      zones={[{ id: "z", name: "Garage", children: [] } as unknown as ZoneWithChildren]}
      defaultZoneId="z"
      boundDataKeysByDevice={{ Clamp: new Set(["power_a"]) }}
      onSubmit={onSubmit}
      onClose={vi.fn()}
    />,
  );
  await userEvent.selectOptions(screen.getAllByRole("combobox")[0], "home_battery");
  await userEvent.type(screen.getByRole("textbox"), "Battery");
  await userEvent.click(screen.getByRole("button", { name: /devices/i }));
  await userEvent.click(await screen.findByText("Clamp"));
  expect(screen.queryByText("Already used")).toBeNull();
  screen.getByText(/reads 1\.9\skW/);
  await userEvent.click(screen.getByRole("button", { name: "Discharging" }));
  await userEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ candidateByDevice: { Clamp: "power_b" }, invertDirection: true }),
  );
});
