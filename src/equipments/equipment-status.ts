/**
 * Equipment availability derivation (spec 116).
 *
 * Pure functions, no I/O. Called from EquipmentManager.getByIdWithDetails /
 * getAllWithDetails to annotate each EquipmentWithDetails with a derived
 * `status` field, and from EquipmentStatusTracker to emit transition events.
 */

import {
  STREAMING_CATEGORIES,
  STREAMING_TIMEOUT_MS,
  DEFAULT_STREAMING_TIMEOUT_MS,
  ELECTRICAL_STREAMING_CATEGORIES,
  METERING_EQUIPMENT_TYPES,
} from "../shared/constants.js";
import type {
  DataBindingWithValue,
  DataCategory,
  DataType,
  Device,
  EquipmentStatus,
  EquipmentStatusReason,
} from "../shared/types.js";
import { parseReadingTime, powerReportedAt } from "../shared/reading-freshness.js";

/**
 * Parse a SQLite-style ISO timestamp ("YYYY-MM-DD HH:MM:SSZ" or strict ISO 8601)
 * to epoch milliseconds. Returns null for null inputs or unparseable values.
 */
function parseTimestamp(iso: string | null): number | null {
  // One parser, shared with the display surfaces that ask the same question
  // of the same timestamps (#832).
  return parseReadingTime(iso);
}

/**
 * Returns true iff the binding is on a streaming category AND its lastUpdated
 * is older than the per-category threshold. Bindings that have never received
 * a value (lastUpdated === null) are NOT stale — we never had any value to
 * begin with, so silence is expected.
 *
 * A **boolean** value on a streaming category is a discrete on/off state, not a
 * live stream: a steady state legitimately does not change, and poll-driven or
 * state-only integrations refresh it on a cadence longer than the streaming
 * window (e.g. Panasonic Comfort Cloud `power`). Its health comes from
 * `device.status`, not from a freshness window, so it is exempt from staleness
 * (issue #422). This mirrors the `SILENCE_EXEMPT_EQUIPMENT_TYPES` exemption for
 * buttons (#348), at the value-type level instead of the equipment-type level.
 * Numeric streaming reads (Shelly / Legrand live clamps) are unaffected.
 *
 * Electrical categories are checked only on metering equipments. A metering
 * smart plug bound to a light or a switch contributes `power` / `current` /
 * `voltage` as a bonus, reported on change: a steady load stops producing
 * updates, and the tight electrical window would then flip the equipment to
 * `degraded` on every reporting cycle without anything being wrong. Where the
 * reading *is* the equipment's job, the window still applies in full.
 *
 * Known trade-off (review): a `switch` used purely as a submeter is exempted
 * too, because it is indistinguishable from a plug controlling a load (both
 * expose a state binding + bonus power), so its electrical freshness is not a
 * health signal and it leans on `device.status`. Gating on "is a metering
 * switch" instead would re-flap every controlled-load plug, which is the very
 * bug this fix removes. The clean fix is to size the electrical window on the
 * *allowed* report interval (Zigbee `max_report_interval`, ~1 h) rather than the
 * typical one, so a genuinely dead submeter is caught without flapping healthy
 * ones — deferred as a follow-up.
 */
export function isStaleBinding(
  category: DataCategory,
  lastUpdated: string | null,
  now: number = Date.now(),
  type?: DataType,
  equipmentType?: string,
): boolean {
  if (!STREAMING_CATEGORIES.has(category)) return false;
  if (type === "boolean") return false; // discrete on/off state, not a live stream
  if (
    ELECTRICAL_STREAMING_CATEGORIES.has(category) &&
    !(equipmentType !== undefined && METERING_EQUIPMENT_TYPES.has(equipmentType))
  ) {
    return false;
  }
  // Spec 271 — a meter's job is its power and its energy. The voltage and the current
  // come beside them, often on change only: a mains voltage hardly moves.
  if ((category === "voltage" || category === "current") && equipmentType !== "solar_panel") {
    return false;
  }
  const updatedMs = parseTimestamp(lastUpdated);
  if (updatedMs === null) return false;
  const timeoutMs = STREAMING_TIMEOUT_MS[category] ?? DEFAULT_STREAMING_TIMEOUT_MS;
  return now - updatedMs > timeoutMs;
}

/**
 * Derive the equipment status from its bindings + the devices backing them.
 *
 * Rules (spec 116 FR3):
 *  - 0 bindings              → "offline"
 *  - all unique devices offline → "offline"
 *  - any device offline OR any streaming binding stale → "degraded"
 *  - otherwise              → "online"
 *
 * `device.status === "unknown"` counts as online (conservative — grey dot, not
 * red, in the existing Devices UI).
 *
 * @param bindings           The equipment's data bindings (already annotated).
 * @param devicesByBindingId Map from binding id to the Device behind it.
 * @param now                Injection point for tests; defaults to Date.now().
 */
/**
 * Equipment types whose devices are event-driven battery hardware (remotes,
 * wireless buttons): they only transmit when actuated, so radio silence is
 * their NORMAL operating mode. Deriving "offline" (integration availability
 * timeouts fire on silence) or "degraded" (any streaming reading they carry
 * misses its window) from that silence produces permanent false alarms
 * — see issue #348, observed with both lora2mqtt (5 min timeout) and
 * Zigbee2MQTT (25 h passive timeout). For these types the only honest
 * derivation from silence is "online"; real health comes out of band
 * (battery_low / vcc values).
 *
 * Trade-off, documented: a genuinely dead remote also shows online. With
 * timeout-based availability the two cases are indistinguishable anyway —
 * the previous behavior just labeled BOTH as broken instead of neither.
 */
const SILENCE_EXEMPT_EQUIPMENT_TYPES: ReadonlySet<string> = new Set(["button"]);

export function deriveEquipmentStatus(
  bindings: DataBindingWithValue[],
  devicesByBindingId: Map<string, Device>,
  now: number = Date.now(),
  equipmentType?: string,
): { status: EquipmentStatus; reason: EquipmentStatusReason | null } {
  if (bindings.length === 0) {
    return {
      status: "offline",
      reason: { offlineDevices: [], staleBindings: [], offlineSince: null },
    };
  }

  // Collect unique devices behind the bindings (an equipment can bind to
  // several devices, and each device can back several bindings).
  const uniqueDevices = new Map<string, Device>();
  for (const binding of bindings) {
    const device = devicesByBindingId.get(binding.id);
    if (device) uniqueDevices.set(device.id, device);
  }

  // For these types silence is normal, and only a device its integration no longer
  // announces is gone (spec 265).
  const silenceExempt = !!equipmentType && SILENCE_EXEMPT_EQUIPMENT_TYPES.has(equipmentType);
  const offlineDevices = [...uniqueDevices.values()].filter(
    (device) => device.status === "offline" && (!silenceExempt || !!device.missingSince),
  );
  const staleBindings = bindings.filter(
    (binding) =>
      !silenceExempt &&
      isStaleBinding(
        binding.category,
        powerReportedAt(equipmentType ?? "", binding, bindings),
        now,
        binding.type,
        equipmentType,
      ),
  );

  const allOffline = uniqueDevices.size > 0 && offlineDevices.length === uniqueDevices.size;
  if (allOffline) {
    return {
      status: "offline",
      reason: {
        offlineDevices: offlineDevices.map((device) => device.name),
        offlineDeviceIds: offlineDevices.map((device) => device.id),
        staleBindings: staleBindings.map((binding) => binding.alias),
        offlineSince: earliestTimestamp([
          ...offlineDevices.map((device) => device.lastSeen),
          ...staleBindings.map((binding) => binding.lastUpdated),
        ]),
      },
    };
  }

  if (offlineDevices.length > 0 || staleBindings.length > 0) {
    return {
      status: "degraded",
      reason: {
        offlineDevices: offlineDevices.map((device) => device.name),
        offlineDeviceIds: offlineDevices.map((device) => device.id),
        staleBindings: staleBindings.map((binding) => binding.alias),
        offlineSince: earliestTimestamp([
          ...offlineDevices.map((device) => device.lastSeen),
          ...staleBindings.map((binding) => binding.lastUpdated),
        ]),
      },
    };
  }

  return { status: "online", reason: null };
}

function earliestTimestamp(values: (string | null)[]): string | null {
  const valid = values.filter((v): v is string => v !== null);
  if (valid.length === 0) return null;
  return valid.reduce((min, v) => (v < min ? v : min));
}
