import type { IntegrationInfo, ServiceInstanceView, ServiceIssue, SetupJob } from "../../types";
import type { ServiceTone } from "../../lib/service-text";
import { ownerOf, type Entry } from "./catalog";

/** A micro-inverter is silent every night: two days before saying anything. */
const SILENT_MS = 2 * 86_400_000;

export type Fault =
  /** `change`: nothing is installed, what was there is set otherwise. */
  | { kind: "installing"; change?: true }
  | { kind: "paused" }
  | { kind: "missing"; capabilities: string[] }
  /** The service of this integration alone: its fault is the integration's. */
  | { kind: "own"; issue: ServiceIssue }
  | { kind: "shared"; issue: ServiceIssue }
  | { kind: "unfinished" }
  /** Signs in on the maker's site. `again`: it already did once. */
  | { kind: "auth"; again: boolean }
  | { kind: "down" }
  | { kind: "silent"; since: string };

/** A setup that installs nothing. */
export const isChange = (job: SetupJob): boolean =>
  !job.steps.some((s) => s.kind === "package" || s.kind === "service");

/**
 * Whether its form still has something to ask. One that signs in on the maker's
 * site is not configured before that, with nothing left to type.
 */
export function isUnfinished(i: IntegrationInfo): boolean {
  if (i.configured && i.status !== "not_configured") return false;
  return !i.supportsOAuth || i.settings.some((s) => s.required && !i.settingValues[s.key]);
}

/** What is wrong with an integration, the first that applies (spec 243, FR8). */
export function faultOf(
  integration: IntegrationInfo,
  context: {
    entries: Entry[];
    instances: ServiceInstanceView[];
    setup: SetupJob | null;
    now?: number;
  },
): Fault | null {
  const { entries, instances, setup, now = Date.now() } = context;
  if (setup?.integrationId === integration.id && setup.status === "running") {
    return isChange(setup) ? { kind: "installing", change: true } : { kind: "installing" };
  }
  if (integration.enabled === false) return { kind: "paused" };
  if (integration.missing?.length) return { kind: "missing", capabilities: integration.missing };

  const connected = integration.status === "connected";
  // Connected as well: an integration sees the broker, not the service behind it.
  const issues =
    integration.serviceIssues ?? (integration.serviceIssue ? [integration.serviceIssue] : []);
  const isOwn = (issue: ServiceIssue) => {
    const service = instances.find((i) => i.id === issue.instanceId);
    return service !== undefined && ownerOf(service, entries) === integration.id;
  };
  const own = issues.find(isOwn);
  if (own) return { kind: "own", issue: own };
  if (issues[0]) return { kind: "shared", issue: issues[0] };

  if (isUnfinished(integration)) return { kind: "unfinished" };
  if (!connected) {
    return integration.supportsOAuth
      ? { kind: "auth", again: integration.deviceCount > 0 }
      : { kind: "down" };
  }
  const { deviceCount, offlineDeviceCount, lastSeen } = integration;
  if (
    deviceCount > 0 &&
    offlineDeviceCount === deviceCount &&
    lastSeen &&
    now - Date.parse(lastSeen) > SILENT_MS
  ) {
    return { kind: "silent", since: lastSeen };
  }
  return null;
}

const RANK: Record<Fault["kind"], number> = {
  own: 0,
  missing: 0,
  unfinished: 0,
  auth: 0,
  down: 0,
  installing: 1,
  silent: 1,
  shared: 2,
  paused: 4,
};
/** Those to fix, then silent, waiting for a service, fine, paused (FR2). */
export const faultRank = (fault: Fault | null): number => (fault ? RANK[fault.kind] : 3);

/** Orange asks for something, red does not work, grey waits or was asked for. */
export function faultTone({ kind }: Fault): ServiceTone {
  if (kind === "installing") return "wait";
  if (kind === "paused" || kind === "shared") return "off";
  return kind === "own" || kind === "down" ? "error" : "warn";
}
