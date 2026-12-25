import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test-utils";
import i18n from "../../i18n";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";

const snapshot = vi.hoisted(() => ({ last: null as string | null }));
vi.mock("../../hooks/useCameraSnapshot", () => ({
  useCameraSnapshot: () => ({
    url: null,
    takenAt: null,
    last: snapshot.last,
    error: true,
    refresh: () => {},
  }),
}));

import { EquipmentWidget } from "../dashboard/EquipmentWidget";
import { CompactEquipmentCard } from "../home/CompactEquipmentCard";

const camera = (monitoring: boolean) =>
  ({
    id: "cam",
    name: "Garage",
    type: "camera",
    enabled: true,
    zoneId: "z",
    status: "online",
    dataBindings: [
      { category: "camera_snapshot_url", alias: "snapshot_url", value: "http://private.invalid" },
      { category: "camera_monitoring", alias: "monitoring", value: monitoring },
    ],
    orderBindings: [],
  }) as unknown as EquipmentWithDetails;

const widget = { id: "w", type: "equipment", equipmentId: "cam" } as unknown as DashboardWidget;
const views = {
  "dashboard tile": (e: EquipmentWithDetails) => (
    <EquipmentWidget widget={widget} equipment={e} onExecuteOrder={vi.fn()} />
  ),
  "room row": (e: EquipmentWithDetails) => (
    <CompactEquipmentCard equipment={e} onExecuteOrder={vi.fn()} />
  ),
};

describe.each(Object.entries(views))("camera without a picture, %s (spec 248)", (_, view) => {
  beforeEach(async () => {
    snapshot.last = null;
    await i18n.changeLanguage("en");
  });
  const notice = () => screen.queryByRole("img", { name: "No picture, Monitoring off" });

  it("shows the monitoring-off sign only when monitoring is off", () => {
    const { unmount } = render(<MemoryRouter>{view(camera(false))}</MemoryRouter>);
    expect(notice()).toBeTruthy();
    unmount();
    render(<MemoryRouter>{view(camera(true))}</MemoryRouter>);
    expect(notice()).toBeNull();
  });

  it("shows the last view under the sign", () => {
    snapshot.last = "data:tiny";
    const { container } = render(<MemoryRouter>{view(camera(false))}</MemoryRouter>);
    expect(container.querySelector('img[src="data:tiny"]')).toBeTruthy();
    expect(screen.getByRole("img", { name: "Monitoring off" })).toBeTruthy();
  });
});
