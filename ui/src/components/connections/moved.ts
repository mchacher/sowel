import type { NeedChoice } from "./needs";

/**
 * Integrations whose devices still send to the former address of a service.
 * Kept in the browser: the change goes on after the page is left, and it is
 * when it ends that there is something to do.
 */
export interface Moved {
  capability: string;
  integrations: string[];
  /** The source before the change: until it differs, nothing moved. */
  from: string;
}

const KEY = "sowel-connections-moved";
export const signatureOf = (source: NeedChoice | undefined) => JSON.stringify(source ?? null);

const all = (): Record<string, Moved> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Moved>;
  } catch {
    return {};
  }
};

export const readMoved = (integrationId: string): Moved | null => all()[integrationId] ?? null;

export function keepMoved(integrationId: string, moved: Moved | null): void {
  const kept = all();
  delete kept[integrationId];
  if (moved) kept[integrationId] = moved;
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Without a store, the page still tells it while it is open.
  }
}
