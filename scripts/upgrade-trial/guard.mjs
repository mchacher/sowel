/**
 * Loaded before the Sowel under trial (`node --import`). Three things:
 *
 * - it reaches nothing but the trial's own stand-ins: the database may be a copy
 *   of a real one, with its brokers, its accounts and its phones;
 * - its clock is the trial's: it starts at a given hour and moves one second at
 *   each step, so that two runs count the same durations, whatever the machine;
 * - it tells the trial when everything asked so far is done (`ping`), and what
 *   would have gone out.
 */
import dgram from "node:dgram";
import dns from "node:dns";
import { createRequire } from "node:module";
import net from "node:net";

/** The ports of the house, and where the stand-ins of this run listen. */
const ports = new Map(Object.entries(JSON.parse(process.env.TRIAL_PORTS ?? "{}")));
const tell = (message) => {
  if (process.connected) process.send?.(message);
};
const refuse = (where) => {
  tell({ blocked: where });
  return Object.assign(new Error(`The upgrade trial reaches nothing outside: ${where}`), {
    code: "ECONNREFUSED",
  });
};

// ------------------------------------------------------------------ Network
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // `net.connect` hands over its arguments already normalized: [[options, listener]].
  const given = Array.isArray(args[0]) ? args[0] : args;
  const [first, second] = given;
  const options =
    typeof first === "object" && first !== null
      ? first
      : typeof first === "string" && !/^\d+$/.test(first)
        ? { path: first }
        : { port: first, host: typeof second === "string" ? second : undefined };
  const { port, path, host = "127.0.0.1" } = options;
  // `node:http` gives an empty path.
  const real = !path && host === "127.0.0.1" ? ports.get(String(port)) : undefined;
  if (real) {
    options.port = real;
    return connect.apply(this, args);
  }
  const error = refuse(path || `${host}:${port}`);
  process.nextTick(() => this.destroy(error));
  return this;
};
dgram.Socket.prototype.send = function (...args) {
  const callback = args.at(-1);
  if (typeof callback === "function") process.nextTick(callback, refuse("a UDP datagram"));
};
dgram.Socket.prototype.addMembership = () => {};
const { lookup } = dns;
dns.lookup = (host, ...rest) =>
  host === "127.0.0.1" ? lookup(host, ...rest) : process.nextTick(rest.at(-1), refuse(host));
dns.promises.lookup = async (host) => {
  throw refuse(host);
};

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "object" && "url" in input ? input.url : input);
  if (url.hostname === "api.telegram.org") {
    tell({ notified: JSON.parse(String(init?.body)).text });
    return new Response('{"ok":true}');
  }
  if (url.hostname === "127.0.0.1" && ports.has(url.port)) return realFetch(input, init);
  throw refuse(url.host);
};

// --------------------------------------------------------------------- Time
let clock = Number(process.env.TRIAL_START_AT);
if (clock) {
  const RealDate = Date;
  globalThis.Date = class Date extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(clock);
      else super(...args);
    }
    static now() {
      return clock;
    }
  };
  // SQLite has its own clock. On another day than the engine's, every reading
  // would be a week old: silent, and left out of what is computed from it.
  const { prototype } = createRequire(process.argv[1])("better-sqlite3");
  const calendar = new prototype.constructor(":memory:");
  const answers = Object.fromEntries(
    ["datetime", "date", "strftime"].map((name) => [
      name,
      (...args) =>
        calendar
          .prepare(`SELECT ${name}(${args.map(() => "?").join(", ")})`)
          .pluck()
          .get(...args.map((arg) => (arg === "now" ? new Date().toISOString() : arg))),
    ]),
  );
  const told = new WeakSet([calendar]);
  for (const method of ["prepare", "exec"]) {
    const real = prototype[method];
    prototype[method] = function (...args) {
      if (!told.has(this)) {
        told.add(this);
        for (const [name, answer] of Object.entries(answers)) {
          this.function(name, { varargs: true }, answer);
        }
        this.function("current_timestamp", () => answers.datetime("now"));
      }
      return real.apply(this, args);
    };
  }
  // A day takes half a minute or more, as the machine goes: what is due later than
  // a few seconds would run in one version and not in the other.
  for (const name of ["setTimeout", "setInterval"]) {
    const real = globalThis[name];
    globalThis[name] = Object.assign(
      (act, delay, ...args) => real(act, delay >= 5000 ? 2 ** 31 - 1 : delay, ...args),
      real,
    );
  }
}

// -------------------------------------------------------------------- Pings
// Every stand-in plugin listens too.
process.setMaxListeners(0);
process.on("message", (message) => {
  if (message?.later) clock += message.later;
  if (message?.ping === undefined) return;
  // What an event sets off runs in the turns that follow it.
  let turns = 20;
  const next = () => {
    if (turns-- > 0) return setImmediate(next);
    clock += 1000;
    return tell({ pong: message.ping });
  };
  next();
});
