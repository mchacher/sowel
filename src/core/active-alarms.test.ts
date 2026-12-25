import { describe, it, expect } from "vitest";
import { EventBus } from "./event-bus.js";
import { ActiveAlarmTracker } from "./active-alarms.js";
import { createLogger } from "./logger.js";

const bus = () => new EventBus(createLogger("silent").logger);
const raise = (b: EventBus, alarmId: string) =>
  b.emit({ type: "system.alarm.raised", alarmId, level: "error", source: "s", message: "m" });

describe("ActiveAlarmTracker", () => {
  it("keeps raised alarms and drops resolved ones", () => {
    const b = bus();
    const t = new ActiveAlarmTracker(b);
    raise(b, "a");
    raise(b, "b");
    b.emit({ type: "system.alarm.resolved", alarmId: "a", source: "s", message: "ok" });
    expect(t.getAll().map((x) => x.alarmId)).toEqual(["b"]);
  });

  it("keeps the i18n key and zone, and a re-raise replaces the entry", () => {
    const b = bus();
    const t = new ActiveAlarmTracker(b);
    b.emit({
      type: "system.alarm.raised",
      alarmId: "a",
      level: "warning",
      source: "order-confirmation",
      message: "m",
      messageKey: "k",
      messageParams: { n: 1 },
      zoneId: "z",
    });
    raise(b, "a");
    expect(t.getAll()).toEqual([{ alarmId: "a", level: "error", source: "s", message: "m" }]);
  });

  it("is bounded", () => {
    const b = bus();
    const t = new ActiveAlarmTracker(b);
    for (let i = 0; i < 250; i++) raise(b, `a${i}`);
    expect(t.getAll()).toHaveLength(200);
    expect(t.getAll()[0].alarmId).toBe("a50");
  });
});
