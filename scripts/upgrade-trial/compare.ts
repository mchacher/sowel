/** What differs between the same day lived on two versions, and whether it was announced. */
import { readFileSync } from "node:fs";
import type { DayRecord } from "./day.js";

/** A category that has another name in the new version. */
export interface Rename {
  kind: "data" | "order";
  from: string;
  to: string;
  /** Only on a device, or only on an equipment. Both by default. */
  on?: "device" | "equipment";
  /** Only for a reading of that type: `boolean`, `enum`… */
  valueType?: string;
  /** Only on those equipment types. */
  types?: string[];
  /** Only for those roles. */
  roles?: string[];
}

/** A difference made on purpose. Name roles and types: a real house has its own names. */
export interface Allowed {
  /** A regular expression on the path. */
  path: string;
  /** Only on those equipment types. */
  types?: string[];
  /** Only when that is what the equipment said at that moment, by path in it. */
  when?: Record<string, unknown>;
  /** Only from that value, `null` for one that did not exist. */
  before?: string | null;
  /** Only to that value, `null` for one that is gone. */
  after?: string | null;
  /** Only on the old version again. */
  back?: boolean;
  why: string;
}

/** What the new version changes on purpose: see `README.md`. */
export interface Expected {
  /** The version it was written against: from another one, nothing is expected. */
  since: string;
  /** Each one MUST happen, everywhere it applies: a rename left out is a difference too. */
  renames: Rename[];
  /** Other announced differences. */
  allowed: Allowed[];
}

/** A table written for a former release has nothing to say of this one. */
export function readExpected(file: string, from: string): Expected {
  const expected = JSON.parse(readFileSync(file, "utf8")) as Expected;
  return expected.since === from ? expected : { since: from, renames: [], allowed: [] };
}

export interface Difference {
  path: string;
  before?: string;
  after?: string;
}

export interface Verdict {
  differences: Difference[];
  /** Announced, or a field that did not exist: for information. */
  notes: Difference[];
  compared: number;
  /** Renames the house had no occasion to meet: announced, but not tested. */
  unmet: Rename[];
}

/** What the API answers may gain a field. What reaches a device, a broker or a phone may not. */
const ANSWERED =
  /^(before any device speaks|off|on|at the end|device [^>]+|modes|charts|tiles|publishers|notifications|recipes) > /;

const FIRST_MOMENT = "before any device speaks";

/** Where a category stands: enough to choose its new name. */
function contextOf(path: string, before: DayRecord) {
  const parts = path.split(" > ");
  if (parts.at(-1) !== "category") return null;
  const plain = (at: string) => {
    const text = before.get(at);
    return text === undefined ? undefined : (JSON.parse(text) as string);
  };
  const role = parts.at(-2)!.replace(/#\d+$/, "");
  if (parts[0].startsWith("device ")) {
    const kind = parts[1] === "data" ? "data" : "order";
    return { on: "device", kind, role, valueType: plain(path.replace(/category$/, "type")) };
  }
  if (parts[0] === "history") {
    const equipment = `on > equipment ${parts[1]}`;
    return {
      on: "equipment",
      kind: "data",
      role,
      type: plain(`${equipment} > type`),
      valueType: plain(`${equipment} > data > ${parts[2]} > type`),
    };
  }
  const [moment, equipment, list] = parts;
  if (!equipment?.startsWith("equipment ")) return null;
  return {
    on: "equipment",
    kind: list === "orders" ? "order" : "data",
    role,
    type: plain(`${moment} > ${equipment} > type`),
    valueType: plain(path.replace(/category$/, "type")),
  };
}

/** Where the equipment a path speaks of is recorded, at that moment if it names one. */
function equipmentAt(path: string): string {
  const [moment, second] = path.split(" > ");
  return moment === "history" ? `on > equipment ${second}` : `${moment} > ${second}`;
}

/** The rename that applies to that value, if any. */
function renameOf(path: string, value: string, before: DayRecord, renames: Rename[]) {
  const context = contextOf(path, before);
  if (!context) return undefined;
  return renames.find(
    (r) =>
      JSON.stringify(r.from) === value &&
      r.kind === context.kind &&
      (r.on === undefined || r.on === context.on) &&
      (r.valueType === undefined || r.valueType === context.valueType) &&
      (r.types === undefined || r.types.includes(context.type ?? "")) &&
      (r.roles === undefined || r.roles.includes(context.role)),
  );
}

/**
 * `back`: the old version again, after the new one. Everything works as before,
 * except that the rows keep the new names until the plugins declare theirs.
 */
export function compare(
  before: DayRecord,
  after: DayRecord,
  { renames, allowed }: Expected,
  { back = false } = {},
): Verdict {
  const isAllowed = ({ path, before: was, after: now }: Difference) =>
    allowed.some((a) => {
      const says = (at: string, value: unknown) =>
        before.get(`${equipmentAt(path)} > ${at}`) === JSON.stringify(value);
      return (
        (back || !a.back) &&
        new RegExp(a.path).test(path) &&
        (a.before === undefined || (a.before ?? undefined) === was) &&
        (a.after === undefined || (a.after ?? undefined) === now) &&
        (a.types === undefined || a.types.some((type) => says("type", type))) &&
        Object.entries(a.when ?? {}).every(([at, value]) => says(at, value))
      );
    });
  const differences: Difference[] = [];
  const notes: Difference[] = [];
  const report = (difference: Difference, minor: boolean) => {
    const known = minor || isAllowed(difference);
    (known ? notes : differences).push(difference);
  };
  const met = new Set<Rename>();
  const containers = new Set<string>();
  for (const path of before.keys()) {
    const parts = path.split(" > ");
    for (let i = 1; i < parts.length; i++) containers.add(parts.slice(0, i).join(" > "));
  }

  for (const [path, value] of before) {
    const now = after.get(path);
    const rename = back ? undefined : renameOf(path, value, before, renames);
    if (rename) met.add(rename);
    const wanted = rename ? JSON.stringify(rename.to) : value;
    if (now === wanted) continue;
    const isCategory = path.endsWith(" > category");
    const isRoles = path.endsWith(" order");
    const minor = back && (isCategory || (path.startsWith(FIRST_MOMENT) && !isRoles));
    report({ path, before: wanted, after: now }, minor);
  }
  for (const [path, value] of after) {
    if (before.has(path)) continue;
    const parent = path.slice(0, path.lastIndexOf(" > "));
    // A field more on something that was there: an API that grew.
    const grew = ANSWERED.test(path) && !parent.endsWith(" > stale") && containers.has(parent);
    report({ path, after: value }, grew);
  }
  return {
    differences,
    notes,
    compared: before.size,
    unmet: back ? [] : renames.filter((r) => !met.has(r)),
  };
}

/**
 * The differences, the same ones together: one cause often shows in fifty places.
 * What reaches a device comes first, and a binding that is gone is one line.
 */
export function describe(differences: readonly Difference[], most = 30): string {
  const parentOf = (path: string) => path.slice(0, path.lastIndexOf(" > "));
  const isRole = (d: Difference) => d.path.endsWith(" > alias");
  const bindings = new Set(differences.filter(isRole).map((d) => parentOf(d.path)));
  const told = differences.filter((d) => isRole(d) || !bindings.has(parentOf(d.path)));
  told.sort((a, b) => Number(ANSWERED.test(a.path)) - Number(ANSWERED.test(b.path)));
  const groups = new Map<string, Difference[]>();
  for (const d of told) {
    const last = d.path.split(" > ").at(-1)!;
    const key = `${last}: ${d.before ?? "(absent)"} -> ${d.after ?? "(gone)"}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const lines = [...groups]
    .slice(0, most)
    .flatMap(([key, places]) => [
      `  ${key.length > 400 ? `${key.slice(0, 400)}…` : key}`,
      ...places.slice(0, 3).map((d) => `      ${d.path}`),
      ...(places.length > 3 ? [`      and ${places.length - 3} more`] : []),
    ]);
  if (groups.size > most) lines.push(`  and ${groups.size - most} other kinds, in the report`);
  return lines.join("\n");
}
