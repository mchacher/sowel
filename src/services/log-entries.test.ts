import { describe, expect, it } from "vitest";
import { LOG_TIME, readLogEntries } from "./log-entries.js";

const at = (n: number) => `2026-12-22T15:59:${String(n % 60).padStart(2, "0")}.${"1".repeat(9)}Z`;
const z2m = (n: number, level: string, message: string) =>
  `${at(n)} [2026-12-22 15:59:10] \x1b[32m${level}\x1b[39m: \t${message}`;
const read = (service: string, ...lines: string[]) => readLogEntries(service, lines.join("\n"));

describe("readLogEntries (spec 238, FR12)", () => {
  it("shows one time, no colour code and no namespace", () => {
    expect(read("zigbee2mqtt", z2m(1, "info", "zh:adapter:transport: Serial port opened"))).toEqual(
      {
        entries: [{ time: at(1), level: "info", text: "Serial port opened", routine: false }],
        routine: 0,
        next: at(1),
      },
    );
  });

  it.each([
    ["OTA update available for 'Shutter_09'", "Shutter_09", "OTA update available"],
    ["Device 'PIR_07' announced itself", "PIR_07", "announced itself"],
    [
      "Shutter 1 (0xd0cf5efffe552425): S520567 - Shutter (Router)",
      "Shutter 1",
      "S520567 - Shutter (Router)",
    ],
  ])("names the device of « %s »", (message, subject, text) => {
    expect(read("zigbee2mqtt", z2m(1, "info", `z2m: ${message}`)).entries[0]).toMatchObject({
      subject,
      text,
      routine: false,
    });
  });

  it("leaves a quoted word that is not a device in its message", () => {
    const text = `Read result of 'genPowerCfg': {"batteryVoltage":25}`;
    const [entry] = read("zigbee2mqtt", z2m(1, "info", `zhc:tz: ${text}`)).entries;
    expect(entry).toEqual({ time: at(1), level: "info", text, routine: false });
  });

  it("reads a device's message as its values, and keeps it whole aside", () => {
    const payload = `{"power":23,"state":"ON","update":{"state":"idle"},"action":null}`;
    const line = z2m(
      1,
      "info",
      `z2m:mqtt: MQTT publish: topic 'zigbee2mqtt/a/Plug', payload '${payload}'`,
    );
    expect(read("zigbee2mqtt", line)).toEqual({
      entries: [
        {
          time: at(1),
          level: "info",
          subject: "a/Plug",
          text: "power 23, state ON",
          detail: payload,
          routine: true,
        },
      ],
      routine: 1,
      next: at(1),
    });
  });

  it("puts a message on several lines back together", () => {
    const { entries } = read(
      "zigbee2mqtt",
      `${at(0)} Starting Zigbee2MQTT without watchdog.`,
      z2m(1, "error", "z2m: Failed to start"),
      `${at(1)} Error: no dongle`,
      `${at(1)}     at open (/app/dist/x.js:1)`,
    );
    expect(entries.map((e) => [e.level, e.text])).toEqual([
      ["info", "Starting Zigbee2MQTT without watchdog."],
      ["error", "Failed to start"],
      ["error", "Error: no dongle\n    at open (/app/dist/x.js:1)"],
    ]);
  });

  it("reads on after a message on several lines, not from its first one", () => {
    const raw = [
      z2m(1, "error", "z2m: Failed to start"),
      `${at(2)} TypeError: x`,
      `${at(3)}     at a`,
    ].join("\n");
    const { next } = readLogEntries("zigbee2mqtt", raw);
    expect(next).toBe(at(3));
    expect(readLogEntries("zigbee2mqtt", raw, next)).toEqual({ entries: [], routine: 0, next });
  });

  it("never hides a crash in the routine line before it", () => {
    const { entries } = read(
      "zigbee2mqtt",
      z2m(1, "info", "z2m:mqtt: MQTT publish: topic 'zigbee2mqtt/P', payload '{\"a\":1}'"),
      `${at(2)} /app/dist/x.js:12`,
      `${at(3)} TypeError: Cannot read properties of undefined`,
    );
    expect(entries.slice(1)).toEqual([
      {
        time: at(2),
        level: "error",
        text: "/app/dist/x.js:12\nTypeError: Cannot read properties of undefined",
        routine: false,
      },
    ]);
  });

  it("knows a device with an apostrophe in its name", () => {
    const { entries } = read(
      "zigbee2mqtt",
      z2m(
        1,
        "info",
        "z2m:mqtt: MQTT publish: topic 'zigbee2mqtt/Lampe d'entrée', payload '{\"a\":1}'",
      ),
      z2m(2, "info", "z2m: OTA update available for 'Lampe d'entrée'"),
      z2m(3, "info", "z2m: Device 'Lampe d'entrée' joined"),
    );
    expect(entries.map((e) => [e.subject, e.text, e.routine])).toEqual([
      ["Lampe d'entrée", "a 1", true],
      ["Lampe d'entrée", "OTA update available", false],
      ["Lampe d'entrée", "joined", false],
    ]);
  });

  it("sets apart the health check of Mosquitto, not a device of the network", () => {
    const { entries, routine } = read(
      "mosquitto",
      `${at(1)} 1797957527: New connection from 127.0.0.1:39167 on port 1883.`,
      `${at(2)} 1797957527: Client 127.0.0.1 [127.0.0.1:39167] disconnected: connection closed by client.`,
      `${at(3)} 1797957528: New connection from 192.0.2.3:62468 on port 1883.`,
      `${at(4)} 1797957529: Error: Address in use`,
    );
    expect(routine).toBe(2);
    expect(entries.filter((e) => !e.routine).map((e) => [e.level, e.text])).toEqual([
      ["info", "New connection from 192.0.2.3:62468 on port 1883."],
      ["error", "Error: Address in use"],
    ]);
  });

  it("never lets routine lines push out an older event", () => {
    const noise = Array.from({ length: 2_000 }, (_, i) =>
      z2m(
        2 + (i % 50),
        "info",
        "z2m:mqtt: MQTT publish: topic 'zigbee2mqtt/P', payload '{\"a\":1}'",
      ),
    );
    const { entries, routine } = read("zigbee2mqtt", z2m(1, "warning", "z2m: Left"), ...noise);
    expect(entries[0]).toMatchObject({ level: "warn", text: "Left" });
    expect(entries).toHaveLength(301);
    expect(routine).toBe(2_000);
  });

  it("gives only what came after the last line shown", () => {
    const raw = [z2m(1, "info", "z2m: one"), z2m(2, "info", "z2m: two")].join("\n");
    expect(at(1)).toMatch(LOG_TIME);
    expect(readLogEntries("zigbee2mqtt", raw, at(1)).entries.map((e) => e.text)).toEqual(["two"]);
  });

  it("shows the lines of a service it does not know as they are", () => {
    expect(read("other", `${at(1)} WARN: low disk`, "cut line").entries).toEqual([
      { time: at(1), level: "warn", text: "WARN: low disk", routine: false },
    ]);
  });
});
