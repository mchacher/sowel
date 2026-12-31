/**
 * Spec 276: what the first page shows is read first. Reads that it does not
 * need, and the full read after the WebSocket opens, wait for it here.
 */

/** A read that never ends must not hold the others back for good. */
const MAX_WAIT_MS = 5_000;

let pending: Promise<void> | null = null;

export function beginFirstLoad(reads: Promise<unknown>[]): void {
  const mine = Promise.race([
    Promise.allSettled(reads),
    new Promise((resolve) => setTimeout(resolve, MAX_WAIT_MS)),
  ]).then(() => {
    if (pending === mine) pending = null;
  });
  pending = mine;
}

/**
 * For an effect of the layout's children: they run before the layout's own,
 * which starts the first load, so this asks once they have all run.
 */
export function afterFirstLoadEffect(run: () => void): void {
  queueMicrotask(() => afterFirstLoad(run));
}

/** Runs now when no first load is under way. */
export function afterFirstLoad(run: () => void): void {
  if (pending) void pending.then(run);
  else run();
}
