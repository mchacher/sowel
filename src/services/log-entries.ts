import type { ServiceLog, ServiceLogEntry } from "../shared/types.js";

// Spec 238 (FR12) — a service's raw log, made readable: one time, a level, the
// device a line is about, and the lines that only repeat what Sowel already
// shows (a device's values, Sowel's own health check) set apart as routine.

/** What is read at first: most lines are routine, so few of them are kept. */
export const LOG_SCAN_LINES = 20_000;
/** What is read again to follow, a couple of seconds after the last read. */
export const LOG_FOLLOW_LINES = 500;
const KEPT_ENTRIES = 500;
const KEPT_ROUTINE = 300;

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;
/** The time Docker puts before each line: always nine decimals, so it sorts as text. */
const DOCKER_TIME = /^(\d{4}-\d{2}-\d{2}T[\d:]{8}\.\d{9}Z) ?(.*)$/;
export const LOG_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{9}Z$/;

type Parsed = Omit<ServiceLogEntry, "time">;

/** One service's line. `null`: the rest of the line before. */
type LineParser = (line: string) => Parsed | null;

function levelOf(word: string | undefined): ServiceLogEntry["level"] {
  const w = word?.toLowerCase() ?? "";
  if (w.includes("error") || w === "fatal") return "error";
  return w.startsWith("warn") ? "warn" : "info";
}

function plain(line: string): Parsed {
  const level = levelOf(/^\W*(\w*error|fatal|warn(?:ing)?)\b/i.exec(line)?.[1]);
  return { level, text: line, routine: false };
}

/** « power 23, state ON »: the values a device sent, without the nested ones. */
function valuesOf(payload: string): string | null {
  try {
    const values: unknown = JSON.parse(payload);
    if (typeof values !== "object" || values === null || Array.isArray(values)) return null;
    const flat = Object.entries(values).filter(([, v]) => v !== null && typeof v !== "object");
    return flat.map(([key, value]) => `${key} ${String(value)}`).join(", ") || null;
  } catch {
    return null;
  }
}

/** `[2026-12-22 15:59:10] info: \tz2m:mqtt: MQTT publish: topic '…', payload '…'` */
const zigbee2mqtt: LineParser = (line) => {
  const head = /^\[[^\]]+\]\s+(\w+):\s+(.*)$/s.exec(line);
  // Its launcher writes without a time; anything else is a message on several lines.
  if (!head) return /^(Using|Starting|Error|Failed)\b/.test(line) ? plain(line) : null;
  const level = levelOf(head[1]);
  const text = head[2].replace(/^[a-z0-9]+(?::[\w-]+)*:\s+/i, "");

  const sent = /^MQTT publish: topic '(.+?)', payload '(.*)'$/s.exec(text);
  if (sent) {
    const topic = sent[1].split("/").slice(1).join("/") || sent[1];
    return {
      level,
      subject: topic,
      text: valuesOf(sent[2]) ?? sent[2],
      detail: sent[2],
      routine: true,
    };
  }
  const about =
    /^(?<text>.+?) for '(?<name>.+)'$/.exec(text) ??
    /^Device '(?<name>.+?)' (?<text>.+)$/.exec(text) ??
    /^(?<name>.+?) \(0x[0-9a-f]{16}\): (?<text>.+)$/.exec(text);
  if (about?.groups) {
    return { level, subject: about.groups.name, text: about.groups.text, routine: false };
  }
  return { level, text, routine: false };
};

/** `1797944658: New connection from 127.0.0.1:39167 on port 1883.` */
const mosquitto: LineParser = (line) => {
  const text = line.replace(/^\d{9,}: /, "");
  // The container's health check connects from inside it and leaves, twice a minute.
  const healthCheck =
    /^New connection from 127\.0\.0\.1:\d+ /.test(text) ||
    /^Client 127\.0\.0\.1 \[127\.0\.0\.1:\d+\] disconnected/.test(text);
  return { ...plain(text), routine: healthCheck };
};

const PARSERS: Record<string, LineParser> = { zigbee2mqtt, mosquitto };

/**
 * The lines of `raw` after `since`, oldest first. Only the last ones are kept,
 * counted apart: routine lines must not push out the ones worth reading.
 */
export function readLogEntries(serviceId: string, raw: string, since?: string): ServiceLog {
  const parse = PARSERS[serviceId] ?? plain;
  const all: ServiceLogEntry[] = [];
  let next = since;
  for (const rawLine of raw.split("\n")) {
    const stamped = DOCKER_TIME.exec(rawLine);
    if (!stamped) continue;
    const [, time, body] = stamped;
    const line = body.replace(ANSI, "").trimEnd();
    if (since && time <= since) continue;
    next = time;
    if (!line.trim()) continue;
    const parsed = parse(line);
    const last = all.at(-1);
    if (parsed) all.push({ time, ...parsed });
    // Never into a routine line, that would hide what a crash says.
    else if (last && !last.routine) {
      last.text += `\n${line}`;
      if (plain(line).level === "error") last.level = "error";
    } else all.push({ time, ...plain(line) });
  }
  let routineLeft = KEPT_ROUTINE;
  let entriesLeft = KEPT_ENTRIES;
  const entries = all
    .reverse()
    .filter((entry) => (entry.routine ? routineLeft-- > 0 : entriesLeft-- > 0))
    .reverse();
  return { entries, routine: all.filter((entry) => entry.routine).length, next };
}
