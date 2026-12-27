import {
  Battery,
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  type LucideProps,
} from "lucide-react";
import type { HomeBattery } from "../../lib/home-battery";

/** Spec 258: the home battery's glyph, a bolt while it is known to charge, else its level. */
export function HomeBatteryIcon({
  battery,
  ...props
}: { battery: Pick<HomeBattery, "state" | "level" | "fresh"> } & LucideProps) {
  if (battery.fresh && battery.state === "charging") return <BatteryCharging {...props} />;
  if (battery.level === null) return <Battery {...props} />;
  if (battery.level >= 80) return <BatteryFull {...props} />;
  if (battery.level >= 30) return <BatteryMedium {...props} />;
  return <BatteryLow {...props} />;
}
