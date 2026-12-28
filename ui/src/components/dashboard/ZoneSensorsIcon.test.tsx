import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { render } from "../../test-utils";
import { MultiSensorIcon, SmokeSensorIcon, WaterLeakSensorIcon } from "./WidgetIcons";
import { ZoneSensorsIcon } from "./ZoneSensorsIcon";
import type { SensorAlert } from "./zone-sensors";

/** The shapes of a drawing, without the ids React generates for its gradients. */
const shapesOf = (icon: ReactElement) =>
  [...render(icon).container.querySelectorAll("svg path, svg rect, svg circle, svg ellipse")].map(
    (shape) => `${shape.tagName} ${shape.getAttribute("d") ?? shape.getAttribute("r")}`,
  );

describe("the drawing of a zone's Sensors tile (#1641)", () => {
  it.each<[SensorAlert[], ReactElement]>([
    [[], <MultiSensorIcon />],
    [["smoke"], <SmokeSensorIcon />],
    [["water_leak"], <WaterLeakSensorIcon />],
    [["smoke", "water_leak"], <SmokeSensorIcon />],
  ])("follows the alerts %o", (alerts, expected) => {
    expect(shapesOf(<ZoneSensorsIcon alerts={alerts} />)).toEqual(shapesOf(expected));
  });
});
