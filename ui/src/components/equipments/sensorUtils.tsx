import { isContactClosed } from "../../../../src/shared/door-state";
import type { TFunction } from "i18next";
import {
  Thermometer,
  Droplets,
  Gauge,
  Sun,
  DoorOpen,
  DoorClosed,
  Wind,
  Cloud,
  CloudRain,
  Volume2,
  Droplet,
  Flame,
  PersonStanding,
  BatteryFull,
  BatteryMedium,
  BatteryLow,
  BatteryCharging,
  CircleDot,
} from "lucide-react";
import type { DataBindingWithValue, DataCategory } from "../../types";
import { EMPTY, formatWithUnit } from "../../lib/format";

/** Sensor data categories (excludes power, energy, etc.) */
export const SENSOR_DATA_CATEGORIES: DataCategory[] = [
  "temperature",
  "temperature_outdoor",
  // Spec 245 — readings that are not a room's air, shown all the same.
  "temperature_water",
  "temperature_soil",
  "temperature_other",
  "temperature_device",
  "humidity",
  "humidity_outdoor",
  "humidity_soil",
  "humidity_other",
  "pressure",
  "luminosity",
  "motion",
  "contact_door",
  "contact_window",
  "co2",
  "voc",
  "wind",
  "rain",
  "noise",
  "water_leak",
  "smoke",
  "action",
  "battery",
  // Spec 258: an annex's home battery is mirrored as a sensor.
  "battery_power",
  "battery_level",
];

/** Priority order for choosing the "primary" sensor icon. */
const CATEGORY_PRIORITY: DataCategory[] = [
  "motion",
  "contact_door",
  "contact_window",
  "action",
  "temperature",
  "temperature_water",
  "temperature_other",
  "temperature_soil",
  "temperature_outdoor",
  "temperature_device",
  "humidity",
  "humidity_soil",
  "humidity_other",
  "humidity_outdoor",
  "luminosity",
  "pressure",
  "wind",
  "rain",
  "noise",
  "co2",
  "voc",
  "water_leak",
  "smoke",
  "battery_power",
  "battery_level",
];

const CATEGORY_KEYS: Partial<Record<DataCategory, string>> = {
  motion: "category.motion",
  temperature: "category.temperature",
  temperature_outdoor: "category.temperature_outdoor",
  temperature_water: "category.temperature_water",
  temperature_soil: "category.temperature_soil",
  temperature_other: "category.temperature_other",
  temperature_device: "category.temperature_device",
  humidity: "category.humidity",
  humidity_outdoor: "category.humidity_outdoor",
  humidity_soil: "category.humidity_soil",
  humidity_other: "category.humidity_other",
  pressure: "category.pressure",
  luminosity: "category.luminosity",
  contact_door: "category.contact_door",
  contact_window: "category.contact_window",
  co2: "category.co2",
  voc: "category.voc",
  water_leak: "category.water_leak",
  smoke: "category.smoke",
  wind: "category.wind",
  rain: "category.rain",
  noise: "category.noise",
  action: "category.action",
  battery: "category.battery",
  battery_power: "category.battery_power",
  battery_level: "category.battery_level",
  battery_cell_voltage: "category.battery_cell_voltage",
};

const ICON_SIZE = 18;
const ICON_STROKE = 1.5;

function iconForCategory(category: DataCategory, value?: unknown): React.ReactNode {
  switch (category) {
    case "temperature":
    case "temperature_outdoor":
    case "temperature_water":
    case "temperature_soil":
    case "temperature_other":
    case "temperature_device":
      return <Thermometer size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "humidity":
    case "humidity_outdoor":
    case "humidity_soil":
    case "humidity_other":
      return <Droplets size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "pressure":
      return <Gauge size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "luminosity":
      return <Sun size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "motion":
      return <PersonStanding size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "contact_door":
    case "contact_window":
      // No reading: it may be open, so it is not drawn closed (#1768).
      return isBooleanActive(category, value) || !isBooleanKnown(category, value) ? (
        <DoorOpen size={ICON_SIZE} strokeWidth={ICON_STROKE} />
      ) : (
        <DoorClosed size={ICON_SIZE} strokeWidth={ICON_STROKE} />
      );
    case "co2":
    case "voc":
      return <Cloud size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "wind":
      return <Wind size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "rain":
      return <CloudRain size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "noise":
      return <Volume2 size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "water_leak":
      return <Droplet size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "smoke":
      return <Flame size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "action":
      return <CircleDot size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    case "battery":
    case "battery_level":
      return getBatteryIcon(typeof value === "number" ? value : null, ICON_SIZE, ICON_STROKE);
    case "battery_power":
      return <BatteryCharging size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
    default:
      return <Gauge size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
  }
}

/** Find the primary data category from bindings, by priority. */
export function getPrimarySensorCategory(bindings: DataBindingWithValue[]): DataCategory | null {
  for (const cat of CATEGORY_PRIORITY) {
    if (bindings.some((b) => b.category === cat)) return cat;
  }
  return bindings.length > 0 ? bindings[0].category : null;
}

/** Get the dynamic icon for a sensor equipment based on its data bindings. */
export function getSensorIcon(bindings: DataBindingWithValue[]): React.ReactNode {
  const primaryCat = getPrimarySensorCategory(bindings);
  if (!primaryCat) return <Gauge size={ICON_SIZE} strokeWidth={ICON_STROKE} />;
  const primaryBinding = bindings.find((b) => b.category === primaryCat);
  return iconForCategory(primaryCat, primaryBinding?.value);
}

/** Get icon for a specific category and value. */
export function getSensorCategoryIcon(category: DataCategory, value?: unknown): React.ReactNode {
  return iconForCategory(category, value);
}

/** Get translated label for a data category. */
export function getSensorCategoryLabel(category: DataCategory, t?: TFunction): string {
  if (t) {
    const key = CATEGORY_KEYS[category];
    return key ? t(key) : category;
  }
  return CATEGORY_KEYS[category] ?? category;
}

/**
 * Normalize the boolean-ish wire values integrations emit (true/false,
 * ON/OFF/TRUE/FALSE in any case, 1/0, and OPEN/CLOSED for contacts) to the
 * raw boolean convention of the category. For contacts the z2m convention is
 * `false = open`, so the explicit "OPEN"/"CLOSED" strings map to that
 * polarity. Returns null when the value is not recognizably boolean.
 * Issue #325 — single authority shared by the desktop SensorValues and the
 * mobile card, so a string-emitting sensor renders the same on both.
 */
function coerceBooleanish(category: string, value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === 0) return value === 1;
  if (typeof value !== "string") return null;
  const v = value.trim().toUpperCase();
  if (category === "contact_door" || category === "contact_window") {
    if (v === "OPEN") return false; // contact=false means open
    if (v === "CLOSED") return true;
  }
  if (v === "ON" || v === "TRUE" || v === "1") return true;
  if (v === "OFF" || v === "FALSE" || v === "0") return false;
  return null;
}

/**
 * Whether a boolean sensor said something Sowel understands. A sensor that never
 * reported is neither active nor at rest: it must not read as safe (#1631).
 */
export function isBooleanKnown(category: string, value: unknown): boolean {
  return coerceBooleanish(category, value) !== null;
}

/** Whether a boolean sensor is in its active state (motion detected, contact open). */
export function isBooleanActive(category: string, value: unknown): boolean {
  const raw = coerceBooleanish(category, value);
  if (category === "contact_door" || category === "contact_window") {
    return raw === false; // contact=false means open
  }
  return raw === true;
}

/**
 * Colour classes for a boolean sensor in its current state (spec 196 colour
 * roles). Motion is activity, so primary; an open contact is a position, so
 * neutral (the word says it); a leak or smoke is an alarm, so error. A sensor
 * at rest is muted. `pill` is a tinted chip, `text` a bare word, `dot` a dot.
 */
export function booleanSensorTone(
  category: string,
  active: boolean,
): { pill: string; text: string; dot: string } {
  if (!active)
    return {
      pill: "bg-border-light text-text-tertiary",
      text: "text-text-tertiary",
      dot: "bg-border",
    };
  if (category === "motion")
    return { pill: "bg-primary/10 text-primary", text: "text-primary", dot: "bg-primary" };
  if (category === "water_leak" || category === "smoke") {
    return { pill: "bg-error/10 text-error", text: "text-error", dot: "bg-error" };
  }
  return {
    pill: "bg-border-light text-text-secondary",
    text: "text-text",
    dot: "bg-text-secondary",
  };
}

/** Check if a category represents a boolean sensor (motion, contact, water_leak, smoke). */
export function isBooleanSensorCategory(category: DataCategory): boolean {
  return ["motion", "contact_door", "contact_window", "water_leak", "smoke"].includes(category);
}

/** Check if motion is currently detected. */
export function isMotionDetected(bindings: DataBindingWithValue[]): boolean {
  return bindings.some((b) => b.category === "motion" && (b.value === true || b.value === "ON"));
}

/**
 * The state of the hand-picked opening drawing on a sensor: open unless each of its
 * contacts says closed (#1768). Empty for another drawing, or without a contact.
 */
export function contactIconState(
  iconKey: string | undefined,
  bindings: readonly { category: string; value: unknown }[],
): { open?: boolean } {
  const contacts = bindings.filter(
    (b) => b.category === "contact_door" || b.category === "contact_window",
  );
  if (iconKey !== "contact_sensor" || contacts.length === 0) return {};
  return { open: !contacts.every((b) => isContactClosed(b.value)) };
}

/** Format a sensor value for compact display (rows, tiles): « 16,5° », « 1 021 mbar ». */
export function formatSensorValue(value: unknown, unit?: string, t?: TFunction): string {
  if (value === null || value === undefined) return "\u2013";
  if (typeof value === "boolean")
    return t ? (value ? t("common.yes") : t("common.no")) : value ? "Oui" : "Non";
  if (typeof value === "number") return formatWithUnit(value, unit, { style: "compact" });
  return String(value);
}

/**
 * Format a boolean sensor value as a translated label. A missing value, or a word
 * Sowel does not know, reads as missing: never "OK" nor "Closed" (#1631).
 */
export function formatBooleanSensor(category: DataCategory, value: unknown, t?: TFunction): string {
  const raw = coerceBooleanish(category, value);
  if (raw === null) return EMPTY;
  const isActive = raw === true;
  // Contact convention: raw false = open.
  const contactOpen = raw === false;
  if (t) {
    switch (category) {
      case "motion":
        return isActive ? t("category.value.motion.detected") : t("category.value.motion.clear");
      case "contact_door":
      case "contact_window":
        return contactOpen ? t("controls.opened") : t("controls.closed");
      case "water_leak":
        return isActive ? t("category.value.water_leak.leak") : t("category.value.water_leak.ok");
      case "smoke":
        return isActive ? t("category.value.smoke.alert") : t("category.value.smoke.ok");
      default:
        return isActive ? t("common.yes") : t("common.no");
    }
  }
  // Fallback without t
  switch (category) {
    case "motion":
      return isActive ? "Detected" : "Clear";
    case "contact_door":
    case "contact_window":
      return contactOpen ? "Open" : "Closed";
    case "water_leak":
      return isActive ? "Leak!" : "OK";
    case "smoke":
      return isActive ? "Alert!" : "OK";
    default:
      return isActive ? "Yes" : "No";
  }
}

/** Filter bindings to only sensor-relevant categories (excluding battery). */
export function getSensorBindings(bindings: DataBindingWithValue[]): DataBindingWithValue[] {
  return bindings.filter(
    (b) => SENSOR_DATA_CATEGORIES.includes(b.category) && b.category !== "battery",
  );
}

/** Get the first battery binding from an equipment's data bindings. */
export function getBatteryBinding(bindings: DataBindingWithValue[]): DataBindingWithValue | null {
  return bindings.find((b) => b.category === "battery") ?? null;
}

/** Get all battery bindings (one per physical module). */
export function getAllBatteryBindings(bindings: DataBindingWithValue[]): DataBindingWithValue[] {
  return bindings.filter((b) => b.category === "battery");
}

/** Get the appropriate battery icon based on level. */
export function getBatteryIcon(
  level: number | null,
  size = 14,
  strokeWidth = 1.5,
): React.ReactNode {
  if (level === null) return <BatteryMedium size={size} strokeWidth={strokeWidth} />;
  if (level <= 20) return <BatteryLow size={size} strokeWidth={strokeWidth} />;
  if (level <= 60) return <BatteryMedium size={size} strokeWidth={strokeWidth} />;
  return <BatteryFull size={size} strokeWidth={strokeWidth} />;
}

/** Get the color class for a battery level. */
export function getBatteryColor(level: number | null): string {
  if (level === null) return "text-text-tertiary";
  if (level < 20) return "text-error";
  if (level < 30) return "text-warning-ink";
  return "text-text-tertiary";
}
