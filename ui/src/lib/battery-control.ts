import type { TFunction } from "i18next";
import type { BatteryControlView } from "../types";

/** What Sowel does with the battery now, null while it does not run it. */
export function batteryControlWords(
  control: BatteryControlView | null,
  t: TFunction,
): string | null {
  if (!control?.enabled) return null;
  if (control.missing) return t(`batteryControl.missing.${control.missing}`);
  return control.reason && t(`batteryControl.reason.${control.reason}`);
}
