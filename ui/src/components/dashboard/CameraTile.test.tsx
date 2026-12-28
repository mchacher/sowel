import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, userEvent, waitFor } from "../../test-utils";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";

vi.mock("../../hooks/useCameraSnapshot", () => ({
  useCameraSnapshot: (_id: string, _enabled: boolean, _ms: number, monitoring?: boolean) => ({
    url: monitoring === false ? null : "blob:view",
    takenAt: null,
    last: "data:last",
    error: false,
    refresh: () => {},
  }),
}));

import { EquipmentWidget } from "./EquipmentWidget";
import { MobileWidgetCard } from "./MobileWidgetCard";
import { EquipmentDetailSheet } from "./WidgetDetailSheet";

const widget = { id: "w", type: "equipment", equipmentId: "cam" } as DashboardWidget;

function camera(monitoring: boolean, over: Partial<EquipmentWithDetails> = {}) {
  return {
    id: "cam",
    name: "Cam Garage",
    type: "camera",
    enabled: true,
    status: "online",
    dataBindings: [
      { alias: "snapshot_url", category: "camera_snapshot_url", value: "x" },
      { alias: "monitoring", category: "camera_monitoring", value: monitoring },
    ],
    orderBindings: [{ alias: "monitoring", category: "set_camera_monitoring", type: "boolean" }],
    ...over,
  } as unknown as EquipmentWithDetails;
}
const pictures = (root: HTMLElement) =>
  [...root.querySelectorAll("img")].map((i) => i.getAttribute("src"));

describe("camera tile (spec 252)", () => {
  function desktop(eq: EquipmentWithDetails, editMode = false, order = async () => {}) {
    const onExecuteOrder = vi.fn(order);
    const { container } = render(
      <MemoryRouter>
        <EquipmentWidget
          widget={widget}
          equipment={eq}
          onExecuteOrder={onExecuteOrder}
          editMode={editMode}
        />
      </MemoryRouter>,
    );
    return { onExecuteOrder, container };
  }

  it("on a computer, switches the monitoring and opens the camera from its picture", async () => {
    const { onExecuteOrder, container } = desktop(camera(true));
    expect(pictures(container)).toEqual(["blob:view"]);
    const links = screen.getAllByRole("link").map((l) => l.getAttribute("href"));
    expect(new Set(links)).toEqual(new Set(["/equipments/cam"]));
    await userEvent.click(screen.getByRole("switch"));
    expect(onExecuteOrder).toHaveBeenCalledExactlyOnceWith("cam", "monitoring", false);
  });

  it("says when the camera could not be switched", async () => {
    desktop(camera(true), false, async () => {
      throw new Error("no");
    });
    await userEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(screen.getByRole("status").textContent).not.toBe(""));
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  });

  it("does nothing while the dashboard is edited", () => {
    const { container } = desktop(camera(true), true);
    expect(screen.getByRole("switch").hasAttribute("disabled")).toBe(true);
    expect(container.querySelector("a img")).toBeNull();
  });

  it("does not switch a disabled camera", () => {
    desktop(camera(true, { enabled: false }));
    expect(screen.getByRole("switch").hasAttribute("disabled")).toBe(true);
  });

  it("has no switch on a camera that takes no order", () => {
    desktop(camera(true, { orderBindings: [] }));
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("on a phone, the picture fills the tile, blurred when monitoring is off", () => {
    const on = render(<MobileWidgetCard widget={widget} equipment={camera(true)} />);
    expect(pictures(on.container)).toEqual(["blob:view"]);
    expect(on.container.textContent).toMatch(/, (Monitoring on|Surveillance active)$/);
    on.unmount();
    const off = render(<MobileWidgetCard widget={widget} equipment={camera(false)} />);
    expect(pictures(off.container)).toEqual(["data:last"]);
    expect(screen.getByRole("img", { name: /.+/ })).not.toBeNull();
  });

  it("its sheet holds the monitoring switch, not the siren, and nothing on a disabled camera", async () => {
    const onExecuteOrder = vi.fn(async () => {});
    const sheet = (eq: EquipmentWithDetails) => (
      <MemoryRouter>
        <EquipmentDetailSheet
          widget={widget}
          equipment={eq}
          onExecuteOrder={onExecuteOrder}
          onClose={() => {}}
        />
      </MemoryRouter>
    );
    const siren = { alias: "siren", category: "trigger_camera_siren", type: "boolean" };
    const armed = camera(true);
    const { rerender } = render(
      sheet({ ...armed, orderBindings: [...armed.orderBindings, siren as never] }),
    );
    await userEvent.click(await screen.findByRole("switch"));
    expect(onExecuteOrder).toHaveBeenCalledExactlyOnceWith("cam", "monitoring", false);
    expect(screen.queryByRole("button", { name: /siren|sirène/i })).toBeNull();
    rerender(sheet(camera(true, { enabled: false })));
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("its sheet holds the arrows and the detection switch, never the spot light (spec 261)", async () => {
    const eq = camera(true, {
      orderBindings: [
        { alias: "monitoring", category: "set_camera_monitoring", type: "boolean" },
        { alias: "ptz", category: "move_camera", type: "enum", enumValues: ["left", "right"] },
        { alias: "detect", category: "set_camera_detection_enabled", type: "boolean" },
        { alias: "spot", category: "set_camera_light_mode", type: "enum" },
      ] as never,
    });
    render(
      <MemoryRouter>
        <EquipmentDetailSheet
          widget={widget}
          equipment={eq}
          onExecuteOrder={async () => {}}
          onClose={() => {}}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("button", { name: /left|gauche/i })).not.toBeNull();
    expect(screen.getAllByRole("switch")).toHaveLength(2);
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
