import type { TFunction } from "i18next";
import type { BatteryControlView } from "../types";
import { formatDay } from "./format";
import { localDateStr } from "./local-date";

/** What Sowel does with the battery now, null while it does not run it. */
export function batteryControlWords(
  control: BatteryControlView | null,
  t: TFunction,
): string | null {
  if (!control?.enabled) return null;
  if (control.missing) return t(`batteryControl.missing.${control.missing}`);
  return control.reason && t(`batteryControl.reason.${control.reason}`);
}

/** When the battery was last full, and when Sowel charges it to 100 % next. */
export function fullChargeWords(control: BatteryControlView, t: TFunction): string[] {
  const { lastAt, dueAt, missed } = control.fullCharge;
  const day = (iso: string) => formatDay(localDateStr(new Date(iso)));
  const last = lastAt && t("batteryControl.lastFull", { day: day(lastAt) });
  // During one, the line above already says so.
  if (control.settings.fullChargeDays === null || control.reason === "full-charge") {
    return last ? [last] : [];
  }
  // A date gone by is one that waits for the next off-peak hours.
  const next =
    dueAt && new Date(dueAt).getTime() > Date.now()
      ? t("batteryControl.nextFull", { day: day(dueAt) })
      : t("batteryControl.nextFullSoon");
  return [last, missed && t("batteryControl.missedFull"), next].filter((s) => !!s) as string[];
}
