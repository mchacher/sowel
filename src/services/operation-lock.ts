/** Thrown when a Docker operation is asked for while another one runs. */
export class OperationInProgressError extends Error {
  constructor(public readonly holder: string) {
    super(`Another operation is in progress: ${holder}`);
    this.name = "OperationInProgressError";
  }
}

/**
 * One Docker operation at a time (spec 238, FR4): a self-update recreates the
 * very container that drives a service install, so neither may start while the
 * other runs. A second caller is refused, not queued: the admin decides again
 * once the first one is over.
 */
export class OperationLock {
  private current: { holder: string } | null = null;

  /** What holds the lock, or null. */
  get holder(): string | null {
    return this.current?.holder ?? null;
  }

  /** Take the lock and get the function that gives it back, once. */
  acquire(holder: string): () => void {
    if (this.current) throw new OperationInProgressError(this.current.holder);
    const mine = { holder };
    this.current = mine;
    return () => {
      if (this.current === mine) this.current = null;
    };
  }
}
