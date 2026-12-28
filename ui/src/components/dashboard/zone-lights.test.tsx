/** #1642 — the lights of a zone, each dimmer on its own scale. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../../api";
import { act, fireEvent, render, screen } from "../../test-utils";
import type { DashboardWidget, EquipmentWithDetails, ZoneWithChildren } from "../../types";
import { ZoneDetailSheet } from "./WidgetDetailSheet";
import { ZoneWidget } from "./ZoneWidget";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  executeZoneOrder: vi.fn(async () => ({ executed: 1, errors: 0 })),
  executeEquipmentOrder: vi.fn(async () => {}),
}));

function light(
  id: string,
  value: number,
  max: number | undefined,
  over: Record<string, unknown> = {},
) {
  const point = { deviceId: id, key: "brightness", alias: "brightness", type: "number" };
  return {
    id,
    name: id,
    zoneId: "z1",
    type: "light_dimmable",
    enabled: true,
    status: "online",
    dataBindings: [{ ...point, category: "light_brightness", value }],
    orderBindings: [{ ...point, category: "set_brightness", ...(max && { min: 0, max }) }],
    ...over,
  } as unknown as EquipmentWithDetails;
}

const ZONE = { id: "z1", name: "Salon", children: [] } as unknown as ZoneWithChildren;
const WIDGET = {
  id: "w1",
  type: "zone",
  zoneId: "z1",
  family: "lights",
} as unknown as DashboardWidget;

const SURFACES = {
  tile: (equipments: EquipmentWithDetails[]) =>
    render(<ZoneWidget widget={WIDGET} zone={ZONE} equipments={equipments} />),
  sheet: (equipments: EquipmentWithDetails[]) =>
    render(
      <ZoneDetailSheet widget={WIDGET} zone={ZONE} equipments={equipments} onClose={vi.fn()} />,
    ),
};

const slider = () => screen.getByRole<HTMLInputElement>("slider");

async function slideTo(value: number) {
  await act(async () => {
    fireEvent.pointerDown(slider());
    fireEvent.change(slider(), { target: { value: String(value) } });
    fireEvent.mouseUp(slider());
  });
}

describe.each(["tile", "sheet"] as const)("the brightness of a zone, on its %s", (surface) => {
  beforeEach(() => vi.clearAllMocks());

  it("counts in percent when its dimmers do", async () => {
    SURFACES[surface]([light("a", 40, 100), light("b", 60, 100)]);
    expect([slider().min, slider().max, slider().value]).toEqual(["0", "100", "50"]);
    expect(screen.getByText(/^50/)).toBeTruthy();
    await slideTo(25);
    expect(api.executeZoneOrder).toHaveBeenCalledExactlyOnceWith("z1", "allLightsBrightness", 25);
    expect(api.executeEquipmentOrder).not.toHaveBeenCalled();
  });

  it("gives each light the same share of its own scale when they differ", async () => {
    SURFACES[surface]([
      light("a", 127, undefined),
      light("b", 100, 100),
      light("disabled", 50, 100, { enabled: false }),
    ]);
    expect([slider().max, slider().value]).toEqual(["100", "67"]);
    await slideTo(50);
    expect(api.executeZoneOrder).not.toHaveBeenCalled();
    expect(vi.mocked(api.executeEquipmentOrder).mock.calls).toEqual([
      ["a", "brightness", 127],
      ["b", "brightness", 50],
    ]);
  });

  it("reads a light whose device is gone on its own scale", () => {
    const gone = light("b", 40, 100);
    gone.orderBindings[0].missing = "device";
    SURFACES[surface]([light("a", 40, 100), gone]);
    expect([slider().max, slider().value]).toEqual(["100", "40"]);
  });

  it("does not turn off a light on a coarse scale at a low level", async () => {
    SURFACES[surface]([light("a", 5, 10), light("b", 100, 100)]);
    await slideTo(4);
    expect(vi.mocked(api.executeEquipmentOrder).mock.calls).toEqual([
      ["a", "brightness", 1],
      ["b", "brightness", 4],
    ]);
  });

  it("sends to the other lights when one refuses", async () => {
    vi.mocked(api.executeEquipmentOrder).mockRejectedValueOnce(new Error("502"));
    SURFACES[surface]([light("a", 127, undefined), light("b", 100, 100)]);
    await slideTo(50);
    expect(api.executeEquipmentOrder).toHaveBeenCalledTimes(2);
  });
});
