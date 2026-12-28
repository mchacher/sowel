// ============================================================
// The equipment safety net: today's whole behaviour
//
// The correct lines and the known defects, put together for the tests.
// ============================================================

import {
  ADDED,
  ADDED_CORE,
  ADDED_SHOWN,
  ADDED_TO_OFFER,
  incompleteName,
  withAdded,
} from "./added.js";
import { CASES, EQUIPMENTS, OFFERED_BINDINGS } from "./cases.js";
import { CORE, type CoreTable } from "./core.js";
import { API_PLANS, KNOWN_DEFECTS } from "./known-defects.js";
import { SURFACES, type Shown, type Surface, type SurfaceTable } from "./surfaces.js";
import type { Bindings, State } from "./view.js";

const NOTHING: Bindings = { data: [], orders: [] };

type Defects<T> = Record<string, T> | undefined;

/** The defects' lines of one equipment. A line that is written twice is an error. */
function withDefects<T extends object>(
  name: string,
  table: T,
  defects: readonly Defects<T>[],
  merge: (all: T, more: T) => T,
): T {
  return defects.reduce<T>((all, lines) => (lines?.[name] ? merge(all, lines[name]) : all), table);
}

function once<T extends object>(name: string, all: T, more: T): T {
  const twice = Object.keys(more).filter((key) => key in all);
  if (twice.length > 0) throw new Error(`${name}: ${twice.join(", ")} written twice`);
  return { ...all, ...more };
}

function correctSurfaces(name: string): SurfaceTable {
  const { like, ...own } = SURFACES[name] ?? {};
  return like === undefined ? own : { ...correctSurfaces(like), ...own };
}

type Lines = Record<State, Partial<Record<Surface, string>>>;

/** The controls and what they send stay those of the existing equipment. */
function withShown({ on, off }: Lines, shown: Partial<Record<Surface, Shown>> = {}): Lines {
  const more = (lines: Lines[State], rank: 0 | 1): Lines[State] =>
    Object.fromEntries(
      Object.entries(lines).map(([surface, line]) => {
        const added = shown[surface as Surface];
        const [, ...controls] = line.split(" >> ");
        const text = typeof added === "object" ? added[rank] : added;
        return [surface, text === undefined ? line : [text, ...controls].join(" >> ")];
      }),
    );
  return { on: more(on, 0), off: more(off, 1) };
}

export function expectedSurfaces(name: string): Lines {
  const incomplete = incompleteName(name);
  if (incomplete) return withShown(expectedSurfaces(incomplete), ADDED_SHOWN[incomplete]);
  const table = withDefects(
    name,
    correctSurfaces(name),
    KNOWN_DEFECTS.map((d) => d.surfaces),
    (all, more) => once(name, all, more),
  );
  const at = (rank: 0 | 1) =>
    Object.fromEntries(
      Object.entries(table).map(([surface, shown]) => [
        surface,
        typeof shown === "string" ? shown : shown[rank],
      ]),
    );
  return { on: at(0), off: at(1) };
}

export function expectedCore(name: string): CoreTable {
  const incomplete = incompleteName(name);
  if (incomplete) return { ...expectedCore(incomplete), ...ADDED_CORE[incomplete] };
  return withDefects(
    name,
    CORE[name] ?? {},
    KNOWN_DEFECTS.map((d) => d.core),
    // The orders are one list, the correct ones here and the others there.
    (all, { orders = [], ...more }) => ({
      ...once(name, all, more),
      orders: [...(all.orders ?? []), ...orders],
    }),
  );
}

/** `alias=value`, every command the surfaces send to the equipment itself, the zone orders aside. */
export function expectedCommands(name: string): string[] {
  const commands = new Set<string>();
  for (const surfaces of Object.values(expectedSurfaces(name))) {
    for (const line of Object.values(surfaces)) {
      for (const control of line.split(" >> ")[1]?.split("; ") ?? []) {
        // `state="ON" and state_2="ON"`: one press, an order to each module.
        for (const command of /: (\w+=.*)$/.exec(control)?.[1].split(" and ") ?? []) {
          if (!/^all[A-Z]/.test(command)) commands.add(command);
        }
      }
    }
  }
  return [...commands];
}

const caseOf = (name: string) => CASES.find((c) => c.name === name)!;

export function expectedUiPlan(name: string): Bindings {
  const wrong = KNOWN_DEFECTS.find((d) => d.uiPlans?.[name])?.uiPlans?.[name];
  return withAdded(wrong ?? caseOf(name).bindings, ADDED[name]);
}

export const expectedApiPlan = (name: string): Bindings =>
  API_PLANS[name] ? withAdded(API_PLANS[name], ADDED[name]) : expectedUiPlan(name);

export function expectedOffer(name: string): Bindings {
  const incomplete = incompleteName(name);
  if (incomplete) return { ...expectedOffer(incomplete), data: [] };
  return withAdded(
    OFFERED_BINDINGS[name] ??
      KNOWN_DEFECTS.find((d) => d.offered?.[name])?.offered?.[name] ??
      NOTHING,
    ADDED_TO_OFFER[name] ?? ADDED[name],
  );
}

/** Every equipment the tables name, to find a name that no equipment bears. */
export function namesWithoutEquipment(): string[] {
  const known = new Set(EQUIPMENTS.map((e) => e.name));
  const named = [
    ...Object.keys(SURFACES),
    ...Object.keys(CORE),
    ...Object.keys(API_PLANS),
    ...Object.keys(OFFERED_BINDINGS),
    ...Object.keys(ADDED),
    ...Object.keys(ADDED_TO_OFFER),
    ...KNOWN_DEFECTS.flatMap((d) =>
      [d.uiPlans, d.offered, d.surfaces, d.core].flatMap((lines) => Object.keys(lines ?? {})),
    ),
  ];
  return named.filter((name) => !known.has(name));
}
