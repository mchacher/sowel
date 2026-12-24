import type { TFunction } from "i18next";
import i18n from "../i18n";
import type { LocalizedText, ServiceInputDef, ServiceInstanceView, ServiceState } from "../types";
import { ApiError } from "../api/client";
import { apiErrorText } from "./api-error";

// Spec 238 — the server gives codes and English; the pages word them.

/** A sentence of the catalog, in the language of the interface. */
export const localized = (text: LocalizedText): string =>
  i18n.language?.startsWith("fr") ? text.fr : text.en;

export type ServiceTone = "ok" | "off" | "wait" | "warn" | "error";

const TONES: Record<ServiceState, ServiceTone> = {
  running: "ok",
  stopped: "off",
  installing: "wait",
  starting: "wait",
  updating: "wait",
  needs_attention: "warn",
  unhealthy: "error",
  error: "error",
  missing: "error",
};

export const serviceTone = (state: ServiceState): ServiceTone => TONES[state];

/** Why a service does not run, when the page has words for it. */
export function serviceReasonText(
  subject: { name: string; state: ServiceState },
  reason: string | null,
  t: TFunction,
): string {
  const { name, state } = subject;
  const key = `services.reason.${reason}`;
  if (reason && i18n.exists(key)) return t(key, { name });
  if (state === "stopped" || state === "missing" || state === "unhealthy") {
    return t(`services.reason.${state}`, { name });
  }
  if (serviceTone(state) === "wait") return t("services.reason.starting", { name });
  return t("services.reason.failed", { name });
}

/** The words for a stable code of the server; undefined for one it did not foresee. */
export function reasonOf(code: string, port: unknown, t: TFunction): string | undefined {
  if (code === "port_taken" && typeof port === "number") {
    return t("services.error.port_taken_known", { port });
  }
  const key = `services.error.${code}`;
  return i18n.exists(key) ? t(key) : undefined;
}

/** A refusal of the services routes, in words. */
export function serviceErrorText(err: unknown, t: TFunction): string {
  const { code, port } = err instanceof ApiError ? err.body : {};
  return (typeof code === "string" && reasonOf(code, port, t)) || apiErrorText(err, t);
}

/** `2.14.4 → 2.15.0`, or the catalog's own numbers when the software is the same. */
export function updateVersions(instance: ServiceInstanceView): { from: string; to: string } {
  const { upstreamVersion, updateUpstreamVersion, version, updateVersion } = instance;
  return updateUpstreamVersion === upstreamVersion
    ? { from: version, to: updateVersion ?? "" }
    : { from: upstreamVersion, to: updateUpstreamVersion ?? "" };
}

/** What an input is set to, as a sentence reads it. */
export function shownInput(
  input: ServiceInputDef,
  value: ServiceInstanceView["inputs"][string] | undefined,
  t: (key: string) => string,
): string {
  if (input.type === "toggle") return t(value === true ? "common.yes" : "common.no");
  const text = String(value ?? "");
  const option = input.options?.find((o) => o.value === text);
  if (option) return localized(option.label);
  // As the picker names it (src/services/serial-devices.ts).
  if (input.type === "serial") {
    return text
      .replace("/dev/serial/by-id/", "")
      .replace(/^usb-/, "")
      .replace(/-if\d+(-port\d+)?$/, "")
      .replaceAll("_", " ");
  }
  return text;
}
