import type { EventBus } from "./event-bus.js";

/** An alarm raised and not yet resolved, as the UI needs it to rebuild its banner. */
export interface ActiveAlarm {
  alarmId: string;
  level: "warning" | "error";
  source: string;
  message: string;
  messageKey?: string;
  messageParams?: Record<string, string | number>;
  zoneId?: string | null;
}

/** Bound on the map: an emitter minting a fresh alarm id per incident cannot grow it forever. */
const MAX_ACTIVE_ALARMS = 200;

/**
 * Remembers `system.alarm.raised` minus `system.alarm.resolved`, keyed by alarm id.
 *
 * Alarms are events, raised once. A client that was disconnected when one was
 * raised or resolved cannot tell from events alone; it reads this list on
 * reconnect (health payload) and rebuilds from it. In memory only: every
 * emitter re-raises or the condition is gone after a restart.
 */
export class ActiveAlarmTracker {
  private alarms = new Map<string, ActiveAlarm>();
  private unsubscribe: () => void;

  constructor(eventBus: EventBus) {
    this.unsubscribe = eventBus.on((event) => {
      if (event.type === "system.alarm.raised") {
        const { alarmId, level, source, message, messageKey, messageParams, zoneId } = event;
        // Delete first so a re-raised alarm counts as the most recent.
        this.alarms.delete(alarmId);
        this.alarms.set(alarmId, {
          alarmId,
          level,
          source,
          message,
          ...(messageKey ? { messageKey } : {}),
          ...(messageParams ? { messageParams } : {}),
          ...(zoneId !== undefined ? { zoneId } : {}),
        });
        if (this.alarms.size > MAX_ACTIVE_ALARMS) {
          this.alarms.delete(this.alarms.keys().next().value as string);
        }
      } else if (event.type === "system.alarm.resolved") {
        this.alarms.delete(event.alarmId);
      }
    });
  }

  getAll(): ActiveAlarm[] {
    return [...this.alarms.values()];
  }

  destroy(): void {
    this.unsubscribe();
  }
}
