/** Spec 258: what measures the battery, in the creation form. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, userEvent } from "../../test-utils";
import { useDevices } from "../../store/useDevices";
import { useEquipments } from "../../store/useEquipments";
import type { Device, DeviceData, EquipmentWithDetails } from "../../types";
import { HomeBatteryDevices } from "./HomeBatteryDevices";

const onChoice = vi.fn();
const last = () => onChoice.mock.lastCall![0];

function devices(values: Record<string, [category: string, value: number | null]>) {
  useDevices.setState({
    devices: Object.fromEntries(
      Object.keys(values).map((id) => [id, { id, name: `The ${id}` } as Device]),
    ),
    deviceData: Object.fromEntries(
      Object.entries(values).map(([id, [category, value]]) => [
        id,
        [{ id: `${id}-d`, key: "p", category, type: "number", value } as unknown as DeviceData],
      ]),
    ),
  });
}
const show = (deviceIds: string[], equipmentId?: string) =>
  render(
    <HomeBatteryDevices
      deviceIds={deviceIds}
      candidateByDevice={{}}
      equipmentId={equipmentId}
      onChoice={onChoice}
    />,
  );
const say = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  onChoice.mockClear();
  useEquipments.setState({ equipments: [] });
});

describe("HomeBatteryDevices", () => {
  it.each([
    [1900, "Charging", false],
    [1900, "Discharging", true],
    [-1900, "Charging", true],
    [-1900, "Discharging", false],
    [-1900, "I don't know", false],
  ])("a meter that reads %i W, %s: reversed %s", async (watts, said, invertDirection) => {
    devices({ clamp: ["power", watts] });
    show(["clamp"]);
    expect(last()).toBeNull();
    await say(said);
    expect(last()).toEqual({ invertDirection });
  });

  it("keeps the answer when the meter changes sign, for the battery does the opposite", async () => {
    devices({ clamp: ["power", 1900] });
    show(["clamp"]);
    await say("Discharging");
    act(() => devices({ clamp: ["power", -800] }));
    expect(screen.getByRole("button", { name: "Charging" }).ariaPressed).toBe("true");
    expect(last()).toEqual({ invertDirection: true });
  });

  it.each([
    [3, /The battery is at rest/],
    [null, /no reading yet/],
  ])("asks nothing of a meter at %s", (watts, words) => {
    devices({ clamp: ["power", watts] });
    show(["clamp"]);
    screen.getByText(words);
    expect(screen.queryByRole("button")).toBeNull();
    expect(last()).toEqual({ invertDirection: false });
  });

  it("asks nothing of the battery's own power", () => {
    devices({ maker: ["battery_power", 1900] });
    show(["maker"]);
    expect(document.body.textContent).toBe("");
    expect(last()).toEqual({ invertDirection: false });
  });

  it("wants a power, and says so once something is chosen", () => {
    devices({ level: ["home_battery_level", 60] });
    show([]).unmount();
    expect(last()).toBeNull();
    show(["level"]);
    screen.getByText("The battery's power is missing: choose a device that measures it.");
    expect(last()).toBeNull();
  });

  it("says which power is read when both give one", () => {
    devices({ maker: ["battery_power", 900], clamp: ["power", 1900] });
    show(["maker", "clamp"]);
    screen.getByText("Power read from “The clamp”");
  });

  describe("the devices of a battery whose direction was reversed", () => {
    const reads = (id: string) =>
      useEquipments.setState({
        equipments: [
          {
            id: "b",
            name: "Pack",
            type: "home_battery",
            invertDirection: true,
            dataBindings: [{ deviceDataId: id }],
          },
        ] as unknown as EquipmentWithDetails[],
      });

    it.each([
      ["the maker's own power", "battery_power", 900],
      ["its meter", "power", -1900],
      ["its meter at rest", "power", 0],
      ["its meter without a reading", "power", null],
    ])("keeps it for %s", (_, category, watts) => {
      reads("same-d");
      devices({ same: [category, watts] });
      show(["same"], "b");
      expect(last()).toEqual({ invertDirection: true });
    });

    it("keeps it for a hybrid inverter that gives the grid's power first", () => {
      reads("bat");
      const point = (id: string, category: string) =>
        ({ id, key: id, category, type: "number", value: 900 }) as unknown as DeviceData;
      useDevices.setState({
        devices: { inverter: { id: "inverter", name: "Inverter" } as Device },
        deviceData: { inverter: [point("ac", "power"), point("bat", "battery_power")] },
      });
      show(["inverter"], "b");
      expect(last()).toEqual({ invertDirection: true });
    });

    it("keeps it on I don't know, and follows an answer", async () => {
      reads("same-d");
      devices({ same: ["power", -1900] });
      show(["same"], "b");
      expect(screen.getByRole("button", { name: "Charging" }).ariaPressed).toBe("true");
      await say("I don't know");
      expect(last()).toEqual({ invertDirection: true });
      await say("Discharging");
      expect(last()).toEqual({ invertDirection: false });
    });

    it("asks again for another meter", () => {
      reads("same-d");
      devices({ clamp: ["power", -1900] });
      show(["clamp"], "b");
      expect(last()).toBeNull();
    });
  });

  it("refuses a meter whose energy counter alone is read elsewhere", () => {
    const point = (id: string, category: string) =>
      ({ id, key: id, category, type: "number", value: 5 }) as unknown as DeviceData;
    useDevices.setState({
      devices: { plug: { id: "plug", name: "Plug" } as Device },
      deviceData: { plug: [point("wh", "energy"), point("w", "power")] },
    });
    useEquipments.setState({
      equipments: [
        { id: "e", name: "Socket", type: "switch", dataBindings: [{ deviceDataId: "wh" }] },
      ] as unknown as EquipmentWithDetails[],
    });
    show(["plug"]);
    screen.getByText(/^“Socket” already uses this meter/);
    expect(last()).toBeNull();
  });

  it("refuses the meter of another equipment, not the battery's own", () => {
    devices({ clamp: ["power", 1900] });
    const reader = (type: string) =>
      useEquipments.setState({
        equipments: [
          { id: "e", name: "Socket", type, dataBindings: [{ deviceDataId: "clamp-d" }] },
        ] as unknown as EquipmentWithDetails[],
      });
    reader("energy_meter");
    const view = show(["clamp"]);
    screen.getByText(/^“Socket” already uses this meter/);
    expect(screen.queryByRole("button")).toBeNull();
    expect(last()).toBeNull();
    view.unmount();
    reader("home_battery"); // a disabled battery that is replaced
    show(["clamp"]);
    screen.getByText(/What is the battery doing/);
  });
});
