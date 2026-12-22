import type { ServiceLogEntry } from "../types";

// Spec 238 (FR12): which lines of a service's log are shown, and how many are kept.

export type LogView = "events" | "alerts" | "all";

const KEPT_ENTRIES = 1_000;
const KEPT_ROUTINE = 500;

/** To the millisecond: not every browser reads the nanoseconds Docker gives. */
export function entryDate(entry: ServiceLogEntry): Date {
  return new Date(`${entry.time.slice(0, 23)}Z`);
}

export function inLogView(entry: ServiceLogEntry, view: LogView, search: string): boolean {
  if (view === "events" && entry.routine) return false;
  if (view === "alerts" && entry.level === "info") return false;
  const wanted = search.trim().toLowerCase();
  if (!wanted) return true;
  return [entry.subject, entry.text, entry.detail].some((s) => s?.toLowerCase().includes(wanted));
}

/** Counted apart, so a page left open keeps its events however much devices send. */
export function addLogEntries(shown: ServiceLogEntry[], more: ServiceLogEntry[]) {
  const all = [...shown, ...more];
  const routine = all.filter((e) => e.routine).length;
  let routineToDrop = routine - KEPT_ROUTINE;
  let entriesToDrop = all.length - routine - KEPT_ENTRIES;
  return all.filter((e) => (e.routine ? routineToDrop-- <= 0 : entriesToDrop-- <= 0));
}
