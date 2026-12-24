import type { TFunction } from "i18next";
import type {
  CapabilityInfo,
  IntegrationInfo,
  ServiceCatalogItem,
  ServiceInstanceView,
  SetupJob,
} from "../../types";
import { ApiError } from "../../api/client";
import { providersOf } from "../../lib/service-form";
import { localized, reasonOf, serviceErrorText, serviceReasonText } from "../../lib/service-text";
import type { Entry, FieldProblem } from "./catalog";
import type { Fault } from "./faults";

/** "A, B and C"; past five, "A, B, C and 4 others". */
export function listNames(names: string[], t: TFunction): string {
  if (names.length > 5) {
    return t("connections.names.others", {
      names: names.slice(0, 3).join(", "),
      count: names.length - 3,
    });
  }
  if (names.length < 2) return names[0] ?? "";
  return t("connections.names.last", {
    names: names.slice(0, -1).join(", "),
    last: names[names.length - 1],
  });
}

export const nameOf = (id: string, entries: Entry[]): string =>
  entries.find((e) => e.id === id)?.name ?? id;

/** The integrations that stop with a service, by name: one in pause does not. */
export const cutOffBy = (
  service: ServiceInstanceView,
  house: { integrations: IntegrationInfo[]; entries: Entry[] },
): string[] =>
  service.plugins
    .filter((id) => house.integrations.some((i) => i.id === id && i.enabled !== false))
    .map((id) => nameOf(id, house.entries));

export function capabilityName(
  capability: string,
  house: { capabilities: Record<string, CapabilityInfo>; services: ServiceCatalogItem[] },
): string {
  const label = house.capabilities[capability]?.label;
  return label
    ? localized(label)
    : (providersOf(capability, house.services)[0]?.name ?? capability);
}

export function daysSince(date: string, t: TFunction): string {
  const days = Math.max(1, Math.round((Date.now() - Date.parse(date)) / 86_400_000));
  return days >= 60
    ? t("connections.months", { count: Math.round(days / 30) })
    : t("connections.days", { count: days });
}

/** The one line a fault takes in the list. */
export function faultText(
  fault: Fault,
  house: { capabilities: Record<string, CapabilityInfo>; services: ServiceCatalogItem[] },
  t: TFunction,
): string {
  switch (fault.kind) {
    case "missing":
      return t("connections.fault.missing", {
        names: listNames(
          fault.capabilities.map((c) => capabilityName(c, house)),
          t,
        ),
      });
    case "own":
      return serviceReasonText(fault.issue, fault.issue.reason, t).replace(/\.$/, "");
    case "shared":
      return t("connections.fault.shared", { name: fault.issue.name });
    case "auth":
      return t(fault.again ? "connections.fault.authAgain" : "connections.fault.auth");
    case "silent":
      return t("connections.fault.silent", { duration: daysSince(fault.since, t) });
    case "installing":
      return t(fault.change ? "connections.fault.changing" : "connections.fault.installing");
    default:
      return t(`connections.fault.${fault.kind}`);
  }
}

export const problemText = (problem: FieldProblem, t: TFunction): string =>
  t(`connections.problem.${problem.reason}`, "limit" in problem ? { limit: problem.limit } : {});

/** The settings the server refused, by key of this integration; null for any other error. */
export function refusedFields(
  err: unknown,
  integrationId: string,
): Record<string, FieldProblem> | null {
  const list = err instanceof ApiError && err.body.code === "invalid_setting" && err.body.settings;
  if (!Array.isArray(list)) return null;
  const prefix = `integration.${integrationId}.`;
  return Object.fromEntries(
    (list as (FieldProblem & { key: string })[]).map(({ key, ...problem }) => [
      key.startsWith(prefix) ? key.slice(prefix.length) : key,
      problem,
    ]),
  );
}

/** Whose integration it is, when the server asks to accept a third party's (spec 089). */
export function communityOwner(err: unknown): string | null {
  const asked = err instanceof ApiError && err.body.code === "community_confirmation";
  return asked && typeof err.body.owner === "string" ? err.body.owner : null;
}

export const isSetupRunning = (err: unknown): boolean =>
  err instanceof ApiError && err.body.code === "setup_running";

/** Why a request was refused. A setup under way names whose it is. */
export function refusalText(err: unknown, entries: Entry[], t: TFunction): string {
  if (err instanceof ApiError && err.body.code === "setup_running") {
    const id = err.body.integrationId;
    return typeof id === "string"
      ? t("connections.setup.otherOf", { name: nameOf(id, entries) })
      : t("connections.setup.other");
  }
  return serviceErrorText(err, t);
}

/** Why a setup stopped: in our words when the reason is known, else Docker's. */
export function setupErrorText(
  error: SetupJob["error"],
  t: TFunction,
  /** The service that was being installed or started. */
  service?: string,
): string {
  if (!error) return t("connections.setup.noReason");
  if (error.code === "not_healthy" && service) {
    return t("connections.setup.notHealthy", { name: service });
  }
  if (error.code === "port_taken") {
    return `${reasonOf(error.code, error.port, t)} ${t("connections.setup.useIt", { choice: t("connections.need.mine") })}`;
  }
  return reasonOf(error.code, error.port, t) ?? (error.message || t("connections.setup.noReason"));
}

/** What Docker or the service said, when our words alone do not tell what to look at. */
export const setupErrorDetail = (error: SetupJob["error"]): string | null =>
  (error && ["not_healthy", "download_failed"].includes(error.code) && error.message) || null;

/** The refusals left once a field has been typed again. */
export const without = (refused: Record<string, FieldProblem>, key: string) =>
  Object.fromEntries(Object.entries(refused).filter(([k]) => k !== key));
