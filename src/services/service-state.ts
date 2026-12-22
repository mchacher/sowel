import type Dockerode from "dockerode";
import type { ServiceState } from "../shared/types.js";

export const RESTART_WINDOW_MS = 10 * 60 * 1000;
export const MAX_RESTARTS_IN_WINDOW = 5;

/** What Docker says when a mapped device is not plugged in. */
const DEVICE_MISSING = /gathering device information|error mounting .*\/dev\/serial/i;

export const isDeviceMissing = (message: string | undefined | null): boolean =>
  DEVICE_MISSING.test(message ?? "");

export interface ObservedState {
  state: ServiceState;
  /** A stable code the UI words, not a sentence. */
  reason: string | null;
}

/** The state of an instance from what Docker says of its container. Pure. */
export function deriveState(
  inspect: Pick<Dockerode.ContainerInspectInfo, "State"> | null,
  restartLoop: boolean,
): ObservedState {
  if (!inspect) return { state: "missing", reason: null };
  const { Status, Error: error, ExitCode, Health } = inspect.State;
  if (Status !== "running" && isDeviceMissing(error)) {
    return { state: "needs_attention", reason: "device_missing" };
  }
  if (restartLoop) return { state: "unhealthy", reason: "restart_loop" };
  switch (Status) {
    case "running":
      if (Health?.Status === "starting") return { state: "starting", reason: null };
      if (Health?.Status === "unhealthy") return { state: "unhealthy", reason: "health_check" };
      return { state: "running", reason: null };
    case "restarting":
      return { state: "starting", reason: null };
    case "created":
      // Docker refused to start it (a port taken, …): not the same as "never started".
      return error
        ? { state: "error", reason: "start_refused" }
        : { state: "stopped", reason: null };
    case "exited":
      return { state: "stopped", reason: ExitCode && error ? "start_refused" : null };
    default:
      return { state: "stopped", reason: null };
  }
}

/** Counts the unexpected ends of each instance over the last ten minutes. */
export class RestartCounter {
  private deaths = new Map<string, number[]>();

  constructor(private now: () => number = () => Date.now()) {}

  record(instanceId: string): void {
    this.deaths.set(instanceId, [...this.recent(instanceId), this.now()]);
  }

  isLooping(instanceId: string): boolean {
    return this.recent(instanceId).length > MAX_RESTARTS_IN_WINDOW;
  }

  clear(instanceId: string): void {
    this.deaths.delete(instanceId);
  }

  private recent(instanceId: string): number[] {
    const since = this.now() - RESTART_WINDOW_MS;
    return (this.deaths.get(instanceId) ?? []).filter((at) => at > since);
  }
}
