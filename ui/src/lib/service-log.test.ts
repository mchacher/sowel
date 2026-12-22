import { describe, expect, it } from "vitest";
import type { ServiceLogEntry } from "../types";
import { addLogEntries, entryDate, inLogView } from "./service-log";

const entry = (over: Partial<ServiceLogEntry> = {}): ServiceLogEntry => ({
  time: "2026-12-22T15:59:11.592959244Z",
  level: "info",
  text: "a line",
  routine: false,
  ...over,
});

describe("a service's log (spec 238, FR12)", () => {
  it("reads a time given to the nanosecond", () => {
    expect(entryDate(entry()).toISOString()).toBe("2026-12-22T15:59:11.592Z");
  });

  it("keeps routine lines for the whole view, and an alert in each", () => {
    const routine = entry({ routine: true });
    const alert = entry({ level: "warn" });
    expect((["events", "alerts", "all"] as const).map((v) => inLogView(routine, v, ""))).toEqual([
      false,
      false,
      true,
    ]);
    expect((["events", "alerts", "all"] as const).every((v) => inLogView(alert, v, ""))).toBe(true);
  });

  it("filters on the device, the text and the message as sent", () => {
    const line = entry({ subject: "PIR_07", text: "power 23", detail: '{"update":1}' });
    expect(["pir", " POWER ", "update"].every((s) => inLogView(line, "all", s))).toBe(true);
    expect(inLogView(line, "all", "shutter")).toBe(false);
  });

  it("drops the oldest routine lines first, never an event for them", () => {
    const noise = Array.from({ length: 600 }, (_, i) => entry({ routine: true, text: `${i}` }));
    const kept = addLogEntries([entry({ text: "event" })], noise);
    expect(kept).toHaveLength(501);
    expect([kept[0].text, kept[1].text, kept.at(-1)!.text]).toEqual(["event", "100", "599"]);
  });
});
