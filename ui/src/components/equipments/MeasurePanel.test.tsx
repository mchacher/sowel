/** Spec 245 — the owner says what a reading measures. */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, userEvent, waitFor } from "../../test-utils";
import { MeasurePanel } from "./MeasurePanel";
import { measureBindings } from "./measure";
import * as api from "../../api";
import type { DataBindingWithValue, DataCategory, EquipmentWithDetails } from "../../types";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  setDataBindingCategory: vi.fn().mockResolvedValue(undefined),
}));

const reading = (category: string, defaultCategory?: string): DataBindingWithValue =>
  ({
    id: `b-${category}`,
    alias: category,
    category: category as DataCategory,
    ...(defaultCategory ? { defaultCategory: defaultCategory as DataCategory } : {}),
    deviceName: "Sonde",
    value: 20,
  }) as DataBindingWithValue;

const equipment = (type: string, ...dataBindings: DataBindingWithValue[]): EquipmentWithDetails =>
  ({
    id: "eq",
    name: "Sonde",
    type,
    dataBindings,
    orderBindings: [],
  }) as unknown as EquipmentWithDetails;

const asked = (type: string, ...b: DataBindingWithValue[]) =>
  measureBindings(equipment(type, ...b)).map((x) => x.category);

describe("measureBindings", () => {
  it("asks about the temperatures and humidities a device cannot place", () => {
    expect(asked("sensor", reading("humidity"), reading("temperature"), reading("motion"))).toEqual(
      ["temperature", "humidity"],
    );
  });

  it("asks nothing about an outdoor probe or a chip, unless the owner said so", () => {
    expect(asked("thermostat", reading("temperature_outdoor"), reading("temperature"))).toEqual([
      "temperature",
    ]);
    expect(asked("sensor", reading("temperature_device"))).toEqual([]);
    expect(asked("sensor", reading("temperature_device", "temperature"))).toEqual([
      "temperature_device",
    ]);
  });

  it("asks on any type for a reading that counts, never on a weather station", () => {
    expect(asked("switch", reading("temperature"))).toEqual(["temperature"]);
    expect(asked("water_heater", reading("temperature_water"))).toEqual([]);
    expect(asked("weather", reading("temperature"), reading("humidity"))).toEqual([]);
  });
});

describe("MeasurePanel", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders nothing without a reading to place", () => {
    const { container } = render(
      <MeasurePanel equipment={equipment("sensor", reading("motion"))} onUpdated={vi.fn()} />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("offers the choices of its kind and saves the pick", async () => {
    const onUpdated = vi.fn();
    render(
      <MeasurePanel equipment={equipment("sensor", reading("humidity"))} onUpdated={onUpdated} />,
    );
    await userEvent.click(screen.getByRole("button"));
    const select = screen.getByRole("combobox");
    expect(Array.from(select.querySelectorAll("option")).map((o) => o.value)).toEqual([
      "humidity",
      "humidity_outdoor",
      "humidity_soil",
      "humidity_other",
    ]);
    await userEvent.selectOptions(select, "humidity_other");
    expect(api.setDataBindingCategory).toHaveBeenCalledWith("eq", "b-humidity", "humidity_other");
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
  });
});
