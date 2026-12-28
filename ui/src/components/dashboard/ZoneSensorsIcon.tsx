import { MultiSensorIcon, SmokeSensorIcon, WaterLeakSensorIcon } from "./WidgetIcons";
import type { SensorAlert } from "./zone-sensors";

/** The drawing of a zone's Sensors tile: the detector in alert, in red, before the usual one (#1641). */
export function ZoneSensorsIcon({ alerts }: { alerts: SensorAlert[] }) {
  if (alerts.length === 0) return <MultiSensorIcon />;
  return (
    <div className="[&_svg]:text-error [&_svg]:max-w-full [&_svg]:h-auto">
      {alerts[0] === "smoke" ? <SmokeSensorIcon /> : <WaterLeakSensorIcon />}
    </div>
  );
}
