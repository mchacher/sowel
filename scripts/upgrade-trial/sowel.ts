/** One start of a built Sowel on the trial's folder, as its container would run it. */
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";

export interface SentOrder {
  plugin: string;
  device: string;
  key: string;
  value: unknown;
}

type FromSowel =
  { order: SentOrder } | { notified: string } | { blocked: string } | { pong: number };

export interface Answer {
  status: number;
  body: unknown;
}

/** The account lives and dies with the house: another way in at each run. */
const throwaway = () => ["Aa1", randomUUID()].join("-");
export const USER = { username: "upgrade-trial", password: throwaway() };

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

export interface StartOptions {
  /** A built checkout: `dist/`, `migrations/`, `node_modules/`, `package.json`. */
  root: string;
  /** The installation: `data/sowel.db` and `plugins/`. It becomes the working folder. */
  house: string;
  /** What the clock says at the start. */
  at: Date;
  /** The stand-ins it may reach: the port it knows, and the one that listens. */
  ports: Record<number, number>;
}

/** Written in the house, the same for every run: `guard.mjs` leads them to the stand-ins. */
export const PORTS = { influx: 8086, broker: 1883, box: 8080 };

export class Sowel {
  /** Everything it logged, one JSON object a line. */
  output = "";
  orders: SentOrder[] = [];
  notified: string[] = [];
  readonly blocked = new Set<string>();
  /** Those started and not stopped, one still starting included. */
  private static readonly running = new Set<Sowel>();
  private static closed = false;
  private token = "";
  private pings = 0;
  private calls = 0;
  private readonly waiting = new Map<number, () => void>();

  private constructor(
    private readonly child: ChildProcess,
    private readonly url: string,
  ) {
    Sowel.running.add(this);
    child.once("exit", () => Sowel.running.delete(this));
    child.stdout!.on("data", (chunk) => (this.output += String(chunk)));
    child.stderr!.on("data", (chunk) => (this.output += String(chunk)));
    child.on("message", (message: FromSowel) => {
      if ("order" in message) this.orders.push(message.order);
      else if ("notified" in message) this.notified.push(message.notified);
      else if ("blocked" in message) this.blocked.add(message.blocked);
      else if ("pong" in message) this.waiting.get(message.pong)?.();
    });
  }

  /** The end of the trial: no other one starts. */
  static async stopAll(): Promise<void> {
    Sowel.closed = true;
    await Promise.all([...Sowel.running].map((sowel) => sowel.stop()));
  }

  static async start({ root, house, at, ports }: StartOptions): Promise<Sowel> {
    const port = await freePort();
    if (Sowel.closed) throw new Error("The trial is over");
    // What its image has in its working folder, beside what is given by path.
    cpSync(join(root, "package.json"), join(house, "package.json"));
    cpSync(join(root, "services"), join(house, "services"), { recursive: true });
    cpSync(join(root, "plugins/registry.json"), join(house, "plugins/registry.json"));
    const child = spawn(
      process.execPath,
      ["--import", join(import.meta.dirname, "guard.mjs"), join(root, "dist/index.js")],
      {
        cwd: house,
        env: {
          // No PATH: of the programs of this machine, only the system's own are found.
          HOME: house,
          NODE_ENV: "production",
          LOG_LEVEL: "info",
          TZ: "Europe/Paris",
          SQLITE_PATH: join(house, "data/sowel.db"),
          API_PORT: String(port),
          API_HOST: "127.0.0.1",
          // One caller here, not 300 requests a minute: see `call`.
          SOWEL_TRUSTED_PROXIES: "127.0.0.1",
          INFLUX_URL: `http://127.0.0.1:${PORTS.influx}`,
          INFLUX_TOKEN: "upgrade-trial",
          // Its clock runs faster than ours.
          JWT_ACCESS_TTL: "864000",
          // A copied database belongs to another Sowel, which would keep this one asleep.
          SOWEL_TAKEOVER: "1",
          TRIAL_PORTS: JSON.stringify(ports),
          TRIAL_START_AT: String(at.getTime()),
        },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      },
    );
    const sowel = new Sowel(child, `http://127.0.0.1:${port}/api/v1`);
    const end = Date.now() + 60_000;
    while (!(await sowel.call("GET", "/auth/status").catch(() => null))) {
      if (sowel.gone || Date.now() > end) {
        await sowel.stop();
        throw new Error(`Sowel did not start from ${root}\n${sowel.output.slice(-3000)}`);
      }
      await sleep(100);
    }
    // The recipes start last, once the plugins are connected. A box of a copied
    // database never will: they stop waiting when its clock says so.
    const patience = setTimeout(() => child.send({ later: 60_000 }), 10_000);
    while (!sowel.output.includes('"Recipe instances restored"')) {
      if (sowel.gone || Date.now() > end) {
        await sowel.stop();
        throw new Error(`The recipes did not start from ${root}\n${sowel.output.slice(-3000)}`);
      }
      await sleep(50);
    }
    clearTimeout(patience);
    return sowel;
  }

  /** The first account of an empty database, or the trial's own in a copied one. */
  async signIn(): Promise<void> {
    const { body } = await this.call("GET", "/auth/status");
    const session = (body as { setupRequired: boolean }).setupRequired
      ? await this.api("POST", "/auth/setup", { ...USER, displayName: "Trial", language: "en" })
      : await this.api("POST", "/auth/login", USER);
    this.token = (session as { accessToken: string }).accessToken;
  }

  async call(method: string, path: string, body?: unknown): Promise<Answer> {
    this.calls++;
    const response = await fetch(this.url + path, {
      method,
      headers: {
        // A new address every hundred requests: the limit is per caller.
        "X-Forwarded-For": `10.0.${Math.floor(this.calls / 25600) % 256}.${Math.floor(this.calls / 100) % 256}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  }

  async api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const answer = await this.call(method, path, body);
    if (answer.status >= 400) {
      throw new Error(
        `${method} ${path} ${JSON.stringify(body) ?? ""}: ${answer.status} ${JSON.stringify(answer.body)}`,
      );
    }
    return answer.body as T;
  }

  /** Say something to the plugins, and wait until Sowel is done with it. */
  async tell(message: object): Promise<void> {
    this.child.send(message);
    await this.settled();
  }

  /** Everything asked so far is done, orders included. */
  async settled(): Promise<void> {
    const ping = ++this.pings;
    await new Promise<void>((done, fail) => {
      const timer = setTimeout(() => fail(new Error("Sowel no longer answers")), 30_000);
      this.waiting.set(ping, () => {
        clearTimeout(timer);
        this.waiting.delete(ping);
        done();
      });
      this.child.send({ ping });
    });
  }

  /** What reached the plugins while `act` ran, sorted: devices answer in no order. */
  async reaching(act: () => Promise<unknown>): Promise<string[]> {
    this.orders = [];
    await act();
    await this.settled();
    return this.orders.map((o) => `${o.device}.${o.key}=${JSON.stringify(o.value)}`).sort();
  }

  /** The errors it logged. The InfluxDB client writes its own on the console. */
  errors(): string[] {
    return this.output.split("\n").flatMap((line) => {
      if (line.startsWith("ERROR: ")) return [line];
      if (!line.startsWith("{")) return [];
      const { level, module, msg, err } = JSON.parse(line) as {
        level: string;
        module?: string;
        msg: string;
        err?: { message?: string } | string;
      };
      if (level !== "error" && level !== "fatal") return [];
      const why = typeof err === "string" ? err : err?.message;
      return [[module ?? "sowel", msg, ...(why ? [why] : [])].join(": ")];
    });
  }

  private get gone(): boolean {
    return this.child.exitCode !== null || this.child.signalCode !== null;
  }

  async stop(): Promise<void> {
    if (this.gone) return;
    const gone = new Promise((done) => this.child.once("exit", done));
    this.child.kill("SIGTERM");
    const killer = setTimeout(() => this.child.kill("SIGKILL"), 12_000);
    await gone;
    clearTimeout(killer);
  }
}
