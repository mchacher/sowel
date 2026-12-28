import { describe, it, expect, vi } from "vitest";
import { render, screen } from "../../test-utils";
import { MobileZoneCard, PickerOverlay } from "./WidgetGrid";
import type { DashboardWidget, EquipmentWithDetails, ZoneWithChildren } from "../../types";

// #538 — in mobile edit mode every card carries the `animate-jiggle` transform.
// A transformed ancestor becomes the containing block + stacking context for
// its `fixed` descendants, which trapped the icon-picker overlay behind sibling
// cards. The fix portals the mobile overlay to <body> so it escapes that
// subtree. jsdom does not compute CSS stacking, but it does model DOM parentage
// exactly — and DOM parentage is what the fix changes.
describe("PickerOverlay", () => {
  it("portals the mobile overlay out of the (transformed) card subtree", () => {
    render(
      <div data-testid="card" style={{ transform: "rotate(0.7deg)" }}>
        <PickerOverlay mobile onDismiss={() => {}}>
          <div data-testid="picker">content</div>
        </PickerOverlay>
      </div>,
    );

    const card = screen.getByTestId("card");
    const picker = screen.getByTestId("picker");

    // Rendered, but NOT a descendant of the transformed card — it escaped to body.
    expect(picker).toBeTruthy();
    expect(card.contains(picker)).toBe(false);
    expect(document.body.contains(picker)).toBe(true);
  });

  it("renders a full-screen backdrop on mobile", () => {
    const onDismiss = vi.fn();
    render(
      <PickerOverlay mobile onDismiss={onDismiss}>
        <div data-testid="picker">content</div>
      </PickerOverlay>,
    );

    // The backdrop is a fixed inset-0 sibling of the picker; clicking it dismisses.
    const backdrop = document.querySelector(".fixed.inset-0.bg-black\\/20");
    expect(backdrop).not.toBeNull();
    (backdrop as HTMLElement).click();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("keeps the desktop popover inline (anchored under its trigger, no portal)", () => {
    render(
      <div data-testid="card">
        <PickerOverlay mobile={false} onDismiss={() => {}}>
          <div data-testid="picker">content</div>
        </PickerOverlay>
      </div>,
    );

    const card = screen.getByTestId("card");
    const picker = screen.getByTestId("picker");

    // Desktop stays in place — the anchored popover must not escape the card.
    expect(card.contains(picker)).toBe(true);
    // And no full-screen backdrop on desktop.
    expect(document.querySelector(".fixed.inset-0.bg-black\\/20")).toBeNull();
  });
});

// Spec 196 (phase 3 review) — a zone tile is named by its text, the gesture
// said after it, instead of an aria-label that hid the state.
describe("MobileZoneCard", () => {
  it("keeps the title and the state in its name, then the gesture", () => {
    const zone = { id: "z1", name: "Salon", children: [] } as unknown as ZoneWithChildren;
    const widget = {
      id: "w1",
      type: "zone",
      zoneId: "z1",
      family: "lights",
      label: "",
    } as unknown as DashboardWidget;
    const lamp = {
      id: "l1",
      zoneId: "z1",
      type: "light_onoff",
      dataBindings: [{ alias: "state", category: "on_off_state", value: true }],
      orderBindings: [],
    } as unknown as EquipmentWithDetails;
    render(<MobileZoneCard widget={widget} zone={zone} equipments={[lamp]} onClick={() => {}} />);
    const button = screen.getByRole("button", { name: /^Salon.*1.*, open details$/ });
    expect(button.getAttribute("aria-label")).toBeNull();
  });
});

describe("MobileZoneCard — heating (spec 217)", () => {
  it.each([
    ["comfort", true],
    ["eco", false],
  ])("a pilot heater in %s: warm is %s", (value, warm) => {
    const { container } = render(
      <MobileZoneCard
        widget={{ id: "w", type: "zone", zoneId: "z1", family: "heating" } as DashboardWidget}
        zone={{ id: "z1", name: "Salon", children: [] } as unknown as ZoneWithChildren}
        equipments={[
          {
            id: "h",
            zoneId: "z1",
            type: "heater",
            dataBindings: [{ alias: "wire", category: "pilot_wire_mode", value }],
            orderBindings: [],
          } as unknown as EquipmentWithDetails,
        ]}
        onClick={() => {}}
      />,
    );
    expect(container.querySelector("svg.text-heat") !== null).toBe(warm);
  });
});
