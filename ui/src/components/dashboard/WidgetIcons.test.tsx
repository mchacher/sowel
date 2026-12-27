/**
 * The custom widget icons are drawings, so most of what they do is not worth a
 * test. The 3D printer's four states are: it is the one icon whose prop is not
 * a boolean, its `error` state is the reason a workshop plug carries it, and a
 * registry entry that stopped matching the component would render an icon
 * frozen in the wrong state with nothing failing.
 */

import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { render } from "../../test-utils";
import {
  AirCompressorIcon,
  AvReceiverIcon,
  GateWidgetIcon,
  HouseBatteryIcon,
  InverterChargerIcon,
  LightBulbIcon,
  PlugWidgetIcon,
  PoolCoverIcon,
  Printer3DIcon,
  SpeakerIcon,
} from "./WidgetIcons";
import {
  CUSTOM_ICON_REGISTRY,
  customIconProps,
  renderWidgetIconWithState,
  renderWidgetStateIcon,
} from "./widget-icons";

function svgOf(node: React.ReactElement): SVGSVGElement {
  const { container } = render(node);
  const svg = container.querySelector("svg");
  expect(svg).toBeTruthy();
  return svg as SVGSVGElement;
}

describe("Printer3DIcon", () => {
  it("rests in the illustration ink, with no filament and no fault badge", () => {
    const svg = svgOf(<Printer3DIcon state="off" />);
    expect(svg.getAttribute("class")).toContain("text-illu");
    expect(svg.querySelector("[data-part='filament']")).toBeNull();
    expect(svg.querySelector("[data-part='error-badge']")).toBeNull();
  });

  it("reads as powered but idle: active tone, still no filament", () => {
    const svg = svgOf(<Printer3DIcon state="on" />);
    expect(svg.getAttribute("class")).toContain("text-active");
    expect(svg.querySelector("[data-part='filament']")).toBeNull();
  });

  it("threads the filament only while printing", () => {
    const svg = svgOf(<Printer3DIcon state="printing" />);
    expect(svg.getAttribute("class")).toContain("text-active");
    expect(svg.querySelector("[data-part='filament']")).toBeTruthy();
  });

  it("shows the fault as a badge, not as a colour alone", () => {
    const svg = svgOf(<Printer3DIcon state="error" />);
    expect(svg.getAttribute("class")).toContain("text-error");
    expect(svg.querySelector("[data-part='error-badge']")).toBeTruthy();
    // A fault is not a print in progress, whatever the plug was doing before.
    expect(svg.querySelector("[data-part='filament']")).toBeNull();
  });

  it("defaults to off, so a caller that says nothing gets the resting shape", () => {
    expect(svgOf(<Printer3DIcon />).getAttribute("data-state")).toBe("off");
  });
});

describe("CUSTOM_ICON_REGISTRY", () => {
  it("gives the workshop icons to the plugs, and every entry a drawing", () => {
    for (const [key, entry] of Object.entries(CUSTOM_ICON_REGISTRY)) {
      expect(entry.component, key).toBeTruthy();
      expect(entry.label.length, key).toBeGreaterThan(0);
      expect(entry.types.length, key).toBeGreaterThan(0);
    }
    expect(CUSTOM_ICON_REGISTRY.air_compressor.types).toContain("switch");
    expect(CUSTOM_ICON_REGISTRY.printer_3d.types).toContain("switch");
  });

  it("hands the picker thumbnail a state its component understands", () => {
    // previewProps drive the picker's grid and nothing else. A key the
    // component ignores would show the icon frozen in the wrong state there.
    const { container } = render(
      createElement(
        CUSTOM_ICON_REGISTRY.printer_3d.component,
        CUSTOM_ICON_REGISTRY.printer_3d.previewProps,
      ),
    );
    expect(container.querySelector("svg")?.getAttribute("data-state")).toBe("off");
  });

  it("draws the compressor at rest until something tells it otherwise", () => {
    const svg = svgOf(<AirCompressorIcon on={false} />);
    expect(svg.getAttribute("class")).toContain("text-illu");
  });
});

/**
 * The defect this pins: a hand-picked icon used to be rendered from its
 * previewProps on every live surface, so a compressor stayed at rest and a
 * plug stayed lit whatever the relay was doing. The drawing must inherit the
 * state props of the type icon it replaces.
 */
describe("renderWidgetStateIcon", () => {
  it("leaves the type icon alone when no icon was picked", () => {
    const typeIcon = <LightBulbIcon on={true} />;
    expect(renderWidgetStateIcon(undefined, typeIcon)).toBe(typeIcon);
    expect(renderWidgetStateIcon("no_such_icon", typeIcon)).toBe(typeIcon);
  });

  it("swaps the drawing and carries the live state across", () => {
    const off = renderWidgetStateIcon("air_compressor", <PlugWidgetIcon on={false} />);
    expect(off.type).toBe(CUSTOM_ICON_REGISTRY.air_compressor.component);
    expect(off.props).toMatchObject({ on: false });

    // The regression: previewProps say `{ on: false }`, so the compressor
    // never lit up when the plug was switched on.
    const on = renderWidgetStateIcon("air_compressor", <PlugWidgetIcon on={true} />);
    expect(on.props).toMatchObject({ on: true });
    expect(svgOf(on).getAttribute("class")).toContain("text-active");
  });

  it("translates the state into the printer's four-valued vocabulary", () => {
    const on = renderWidgetStateIcon("printer_3d", <PlugWidgetIcon on={true} />);
    expect(svgOf(on).getAttribute("data-state")).toBe("on");
    const off = renderWidgetStateIcon("printer_3d", <PlugWidgetIcon on={false} />);
    expect(svgOf(off).getAttribute("data-state")).toBe("off");
  });

  it("fills a drawing's own boolean from whichever one its widget computed", () => {
    // The picker offers every icon under "other", so a gate can be given the
    // plug: `open` has to reach the drawing that reads `on`, and back.
    const plugOnGate = renderWidgetStateIcon("plug", <GateWidgetIcon open={true} />);
    expect(plugOnGate.props).toMatchObject({ on: true });

    const gateOnPlug = renderWidgetStateIcon("gate", <PlugWidgetIcon on={false} />);
    expect(gateOnPlug.props).toMatchObject({ open: false });
  });

  it("leaves a stateless drawing stateless", () => {
    // Sensor icons take no props: nothing to fill in, and nothing invented.
    expect(customIconProps(CUSTOM_ICON_REGISTRY.multi_sensor, {})).toEqual({});
  });

  it("keeps the numeric state of a cover, which has no boolean to inherit", () => {
    const cover = renderWidgetStateIcon("pool_cover", <PoolCoverIcon position={40} />);
    expect(cover.props).toMatchObject({ position: 40 });
  });
});

describe("audio and home energy drawings (spec 260)", () => {
  it("lights the receiver's display only when it is on", () => {
    const on = svgOf(<AvReceiverIcon on={true} />);
    expect(on.getAttribute("class")).toContain("text-active");
    expect(on.querySelector("[data-part='display']")).toBeTruthy();
    const off = svgOf(<AvReceiverIcon on={false} />);
    expect(off.getAttribute("class")).toContain("text-illu");
    expect(off.querySelector("[data-part='display']")).toBeNull();
  });

  it("sends sound out of the speaker only when it plays", () => {
    const on = svgOf(<SpeakerIcon on={true} />);
    expect(on.querySelector("[data-part='sound']")).toBeTruthy();
    expect(on.getAttribute("class")).toContain("text-active");
    const off = svgOf(<SpeakerIcon on={false} />);
    expect(off.querySelector("[data-part='sound']")).toBeNull();
    expect(off.getAttribute("class")).toContain("text-illu");
  });

  it("rests the inverter when nothing says it runs", () => {
    expect(svgOf(<InverterChargerIcon />).getAttribute("class")).toContain("text-illu");
  });

  it("draws a charging battery with its level and its lightning badge", () => {
    const svg = svgOf(<HouseBatteryIcon chargePct={62} charging={true} />);
    expect(svg.getAttribute("data-state")).toBe("charging");
    expect(svg.getAttribute("data-level")).toBe("62");
    expect(svg.getAttribute("class")).toContain("text-active");
    expect(svg.querySelector("[data-part='charging']")).toBeTruthy();
    expect(svg.querySelector("[data-part='discharging']")).toBeNull();
  });

  it("draws a discharging battery with the arrow, not the lightning", () => {
    const svg = svgOf(<HouseBatteryIcon chargePct={50} discharging={true} charging={true} />);
    expect(svg.querySelector("[data-part='discharging']")).toBeTruthy();
    expect(svg.querySelector("[data-part='charging']")).toBeNull();
  });

  it("rests an idle battery, and invents no level it was not given", () => {
    const svg = svgOf(<HouseBatteryIcon chargePct={null} />);
    expect(svg.getAttribute("class")).toContain("text-illu");
    expect(svg.hasAttribute("data-level")).toBe(false);
    expect(svg.querySelector("[data-part='charging']")).toBeNull();
    expect(svg.querySelector("[data-part='discharging']")).toBeNull();
  });

  it("clamps the level to the battery", () => {
    expect(svgOf(<HouseBatteryIcon chargePct={-5} />).getAttribute("data-level")).toBe("0");
    expect(svgOf(<HouseBatteryIcon chargePct={130} />).getAttribute("data-level")).toBe("100");
    expect(svgOf(<HouseBatteryIcon chargePct={47} />).getAttribute("data-level")).toBe("47");
  });

  it("lets the UPS severity win over the amber", () => {
    const error = svgOf(<HouseBatteryIcon chargePct={8} discharging={true} severity="error" />);
    expect(error.getAttribute("class")).toContain("text-error");
    expect(error.querySelector("[data-part='discharging']")).toBeTruthy();
    const warning = svgOf(
      <HouseBatteryIcon chargePct={80} discharging={true} severity="warning" />,
    );
    expect(warning.getAttribute("class")).toContain("text-warning-ink");
  });

  it("offers each drawing first on the equipment it is drawn for", () => {
    expect(CUSTOM_ICON_REGISTRY.av_receiver.types).toContain("media_player");
    expect(CUSTOM_ICON_REGISTRY.speaker.types).toContain("media_player");
    expect(CUSTOM_ICON_REGISTRY.house_battery.types).toContain("ups");
    expect(CUSTOM_ICON_REGISTRY.inverter_charger.types).toEqual(
      expect.arrayContaining(["sensor", "ups"]),
    );
  });

  it("renders every new picker thumbnail", () => {
    for (const key of ["av_receiver", "speaker", "house_battery", "inverter_charger"]) {
      const entry = CUSTOM_ICON_REGISTRY[key];
      const { container } = render(createElement(entry.component, entry.previewProps));
      expect(container.querySelector("svg"), key).toBeTruthy();
    }
  });
});

describe("renderWidgetIconWithState (spec 260)", () => {
  const typeIcon = <svg data-type-icon="ups" />;

  it("leaves the type icon alone when nothing, or nothing known, was picked", () => {
    expect(renderWidgetIconWithState(undefined, typeIcon, { on: true })).toBe(typeIcon);
    expect(renderWidgetIconWithState("no_such_icon", typeIcon, { on: true })).toBe(typeIcon);
  });

  it("hands the picked drawing the state given beside the type icon", () => {
    const icon = renderWidgetIconWithState("house_battery", typeIcon, {
      chargePct: 33,
      charging: true,
      discharging: false,
      on: true,
    });
    expect(icon.type).toBe(CUSTOM_ICON_REGISTRY.house_battery.component);
    expect(icon.props).toMatchObject({ chargePct: 33, charging: true });
  });
});

describe("house battery picked off a UPS (spec 260)", () => {
  it("charges while the equipment it stands for is on", () => {
    const on = renderWidgetStateIcon("house_battery", <PlugWidgetIcon on={true} />);
    expect(svgOf(on).getAttribute("data-state")).toBe("charging");
    const off = renderWidgetStateIcon("house_battery", <PlugWidgetIcon on={false} />);
    expect(svgOf(off).getAttribute("data-state")).toBe("idle");
  });

  it("reads no charge from a cover's position", () => {
    const icon = renderWidgetStateIcon("house_battery", <PoolCoverIcon position={40} />);
    expect(svgOf(icon).hasAttribute("data-level")).toBe(false);
  });

  it("hands a cover drawing picked for a UPS no position from the charge", () => {
    const icon = renderWidgetIconWithState("pool_cover", <svg />, {
      chargePct: 62,
      charging: true,
      discharging: false,
      on: true,
    });
    expect(icon.props).not.toHaveProperty("position");
    expect(icon.props).not.toHaveProperty("level");
  });
});

describe("house battery — charge in figures and current (spec 260, FR6)", () => {
  it("writes the charge beside the rack", () => {
    const svg = svgOf(<HouseBatteryIcon chargePct={31} />);
    const text = svg.querySelector("[data-part='level-text']");
    expect(text?.getAttribute("data-value")).toBe("31");
    expect(text?.textContent).toBe("31%");
  });

  it("writes no figure without a charge", () => {
    expect(svgOf(<HouseBatteryIcon />).querySelector("[data-part='level-text']")).toBeNull();
  });

  it("draws an upward arrow that thickens with the charge current, capped at the rating", () => {
    const strokeAt = (currentA: number) =>
      Number(
        svgOf(<HouseBatteryIcon charging currentA={currentA} ratedCurrentA={160} />)
          .querySelector("[data-part='flow']")
          ?.getAttribute("data-stroke"),
      );
    const half = svgOf(<HouseBatteryIcon charging currentA={80} ratedCurrentA={160} />);
    expect(half.querySelector("[data-part='flow']")?.getAttribute("data-direction")).toBe("up");
    expect(strokeAt(80)).toBeCloseTo(2.6);
    expect(strokeAt(160)).toBeCloseTo(4);
    expect(strokeAt(400)).toBeCloseTo(4);
    expect(strokeAt(10)).toBeLessThan(strokeAt(80));
  });

  it("points the arrow down while discharging, in place of the badge's arrow", () => {
    const svg = svgOf(<HouseBatteryIcon discharging currentA={-20} ratedCurrentA={240} />);
    expect(svg.querySelector("[data-part='flow']")?.getAttribute("data-direction")).toBe("down");
    expect(svg.querySelector("[data-part='discharging']")).toBeNull();
  });

  it("draws no arrow without a current", () => {
    expect(svgOf(<HouseBatteryIcon charging />).querySelector("[data-part='flow']")).toBeNull();
  });
});
