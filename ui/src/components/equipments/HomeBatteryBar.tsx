import { HOME_BATTERY_COLOR } from "../../lib/home-battery";

/** The home battery's level (spec 258), a bar over its track. The figure sits beside it. */
export function HomeBatteryBar({ level }: { level: number }) {
  return (
    <div
      className="h-1.5 w-full rounded-full overflow-hidden bg-(--n-100)"
      aria-hidden="true"
      data-testid="home-battery-bar"
    >
      <div
        className="h-full rounded-full"
        style={{ width: `${level}%`, background: HOME_BATTERY_COLOR }}
      />
    </div>
  );
}
