// ============================================================
// Does a device's declaration say what Sowel will read? (spec 268, #1625)
//
// A pure function: the declaration in, the findings out. It changes nothing,
// refuses nothing and logs nothing, so the core can call it at discovery and a
// plugin's own tests can call it too. It imports no manager and no logger.
// ============================================================

import { brightnessScale } from "./brightness.js";
import {
  DATA_CATEGORIES,
  ORDER_CATEGORIES,
  type DataCategoryRule,
  type OrderCategoryRule,
} from "./category-table.js";
import { ALIAS_DEFAULTS_OFF } from "./history-defaults.js";
import { currentCategory, currentOrderCategory } from "./former-names.js";
import { isPoolHeatPumpDevice } from "./pool-heat-pump.js";
import { correctMeasureCategory } from "./measure-categories.js";
import type { DataCategory, DataType } from "./types.js";
import { isCategoryTypeMismatch } from "./value-normalization.js";

export type FindingCode =
  | "unknown_category"
  | "unknown_type"
  | "type"
  | "unit"
  | "value"
  | "range"
  | "no_state"
  | "running_total";

/**
 * `error`: Sowel ignores the point or reads it wrong.
 * `notice`: outside the contract, and it still works.
 */
export type FindingLevel = "error" | "notice";

export interface DeclarationFinding {
  code: FindingCode;
  level: FindingLevel;
  side: "data" | "order";
  key: string;
  /** The category as Sowel stores it, former names translated (spec 264). */
  category: string | undefined;
  message: string;
}

/** Plugins are runtime JavaScript: their words are strings until checked. */
export interface DeclaredPoint {
  key: string;
  type: string;
  category?: string;
  unit?: string;
  enumValues?: readonly string[];
  min?: number;
  max?: number;
}
export interface DeclaredDevice {
  data?: readonly DeclaredPoint[];
  orders?: readonly DeclaredPoint[];
}

const DATA_TYPES: ReadonlySet<string> = new Set<DataType>([
  "boolean",
  "number",
  "enum",
  "text",
  "json",
]);

/** What names a running count, in the key of a point that Sowel adds up. */
const RUNNING_TOTAL = /total|cumul|lifetime|counter|index|today|daily|monthly/i;

/** By way of counting: why a running total is wrong there, and where it goes. */
const TOTAL_ADDED_UP: Partial<Record<NonNullable<DataCategoryRule["counts"]>, string>> = {
  increment:
    "`energy` is what was added since the previous report, and Sowel adds the reports up: publish a total under `generic`",
  hour: "`rain` is the total of one clock hour, and Sowel adds the hours up: publish a running total as `sum_rain_1`, `sum_rain_24` or `rain_today`, or under `generic`",
};

/** The readings that say whether an equipment is on: its own, or a machine's state. */
const ON_OFF_READINGS: ReadonlySet<string> = new Set<DataCategory>([
  "on_off_state",
  "appliance_state",
]);

function dataRule(category: string): DataCategoryRule | undefined {
  return Object.hasOwn(DATA_CATEGORIES, category)
    ? DATA_CATEGORIES[category as DataCategory]
    : undefined;
}

function orderRule(category: string): OrderCategoryRule | undefined {
  return Object.hasOwn(ORDER_CATEGORIES, category)
    ? ORDER_CATEGORIES[category as keyof typeof ORDER_CATEGORIES]
    : undefined;
}

const quoted = (words: readonly string[]) => words.map((w) => `"${w}"`).join(", ");

export function checkDeclaration(device: DeclaredDevice): DeclarationFinding[] {
  // The same translation as at discovery: a former name is not a mistake.
  const data = (device.data ?? []).map((d) => ({
    ...d,
    category: currentCategory(
      correctMeasureCategory(d.key, d.category as DataCategory),
      d.type as DataType,
    ) as string | undefined,
  }));
  const orders = (device.orders ?? []).map((o) => ({
    ...o,
    category: currentOrderCategory(o.category) as string | undefined,
  }));

  // Its contract takes the maker's words, where a thermostat's has a closed list.
  const anyMode = isPoolHeatPumpDevice(data, orders);
  const findings: DeclarationFinding[] = [];
  const add =
    (side: "data" | "order", point: DeclaredPoint) =>
    (code: FindingCode, level: FindingLevel, message: string): void => {
      findings.push({ code, level, side, key: point.key, category: point.category, message });
    };

  for (const point of data) {
    const found = add("data", point);
    const rule = point.category === undefined ? undefined : dataRule(point.category);
    if (!rule) {
      found(
        "unknown_category",
        "error",
        point.category === undefined
          ? 'A reading needs a category; "generic" when none fits'
          : `Sowel does not know the category "${point.category}" and reads nothing from it`,
      );
      checkType(point, [], found);
      continue;
    }
    checkType(point, rule.types, found);
    checkUnit(point, rule, rule.tolerant, found);
    if (!(anyMode && point.category === "operation_mode")) checkValues(point, rule, found);
    const total = rule.counts === undefined ? undefined : TOTAL_ADDED_UP[rule.counts];
    if (
      total &&
      // Another quantity of the category: a rain probability is not added up.
      (!point.unit || point.unit === rule.unit || !rule.accepts?.includes(point.unit)) &&
      RUNNING_TOTAL.test(point.key) &&
      // A counter Sowel knows by its key and keeps out of the history.
      !ALIAS_DEFAULTS_OFF.has(point.key)
    ) {
      found("running_total", "error", total);
    }
  }

  for (const point of orders) {
    const found = add("order", point);
    // An order without a category is legitimate: the equipment shows it as an extra.
    if (point.category === undefined || point.category === null) {
      checkType(point, [], found);
      continue;
    }
    const rule = orderRule(point.category);
    if (!rule) {
      if (point.category === "generic") {
        found("unknown_category", "notice", "An order has no `generic` category: leave it out");
      } else {
        found(
          "unknown_category",
          "error",
          `Sowel does not know the order category "${point.category}" and offers it as an extra`,
        );
      }
      checkType(point, [], found);
      continue;
    }
    checkType(point, rule.types, found);
    const reading = rule.reading === null ? undefined : DATA_CATEGORIES[rule.reading];
    if (reading) checkUnit(point, reading, reading.tolerant, found);
    checkValues(point, rule, found);
    if (point.category === "set_brightness") {
      const inPercent = [point, ...data.filter((d) => d.key === point.key)].some(
        (p) => p.unit?.trim() === "%",
      );
      const { min, max } = brightnessScale(point);
      if (inPercent && max > 100) {
        found(
          "range",
          "error",
          `The level is in %, and Sowel reads it on the order's scale, here ${min} to ${max}: declare \`min: 0\` and \`max: 100\``,
        );
      }
    }
    if (point.category === "toggle_power") {
      // A number under the same key is a measure (`power` in W), not the relay's state.
      const own = data.find((d) => d.key === point.key && d.type !== "number");
      const says = (d: DeclaredPoint) =>
        d.category !== undefined && ON_OFF_READINGS.has(d.category);
      if (own ? !says(own) : !data.some(says)) {
        found(
          "no_state",
          own ? "error" : "notice",
          own
            ? `The reading "${own.key}" is \`${own.category}\`: declare it \`on_off_state\`, or Sowel does not know whether it is on`
            : "No `on_off_state` reading says whether it is on",
        );
      }
    }
  }
  return findings;
}

type Report = (code: FindingCode, level: FindingLevel, message: string) => void;

function checkType(point: DeclaredPoint, accepted: readonly DataType[], found: Report): void {
  // `string` is a common slip for `text`, and is stored and shown the same.
  const type = (point.type === "string" ? "text" : point.type) as DataType;
  const values = point.enumValues ? [...point.enumValues] : undefined;
  if (accepted.length > 0 && accepted.every((t) => isCategoryTypeMismatch(t, type, values))) {
    found(
      "type",
      "error",
      `\`${point.category}\` is ${accepted.map((t) => `\`${t}\``).join(" or ")}, not \`${point.type}\``,
    );
  } else if (!DATA_TYPES.has(point.type)) {
    found(
      "unknown_type",
      "notice",
      `The type "${point.type}" does not exist: use ${[...DATA_TYPES].map((t) => `\`${t}\``).join(", ")}`,
    );
  }
}

function checkUnit(
  point: DeclaredPoint,
  rule: DataCategoryRule,
  tolerant: boolean | undefined,
  found: Report,
): void {
  if (!rule.unit || !point.unit) return;
  const unit = point.unit.trim();
  if (unit === "" || unit === rule.unit || rule.accepts?.includes(unit)) return;
  found(
    "unit",
    tolerant ? "notice" : "error",
    `Sowel reads \`${point.category}\` in ${rule.unit} and does not convert "${unit}"`,
  );
}

function checkValues(
  point: DeclaredPoint,
  rule: DataCategoryRule | OrderCategoryRule,
  found: Report,
): void {
  const outside = (point.enumValues ?? []).filter((v) => rule.values && !rule.values.includes(v));
  if (outside.length === 0 || !rule.values) return;
  found(
    "value",
    rule.tolerant ? "notice" : "error",
    `\`${point.category}\` does not know ${quoted(outside)}: the values are ${quoted(rule.values)}`,
  );
}
