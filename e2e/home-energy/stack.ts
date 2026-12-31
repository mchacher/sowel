/**
 * A throwaway Sowel: the built server on an empty database, with its own
 * InfluxDB in Docker. Free ports, a temporary folder, nothing kept: it never
 * meets another Sowel of the machine.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";

const ROOT = resolve(import.meta.dirname, "../..");
const ORG = "sowel";
const TOKEN = "e2e-only-token";
const IMAGE = "influxdb:2.7";

export interface StackOptions {
  /** A built UI to serve. None by default: `ui-dist/` is tracked, tests never read it. */
  ui?: string;
  /** Folders of plugins or recipes to install, each with its `manifest.json` and `dist/`. */
  packages?: string[];
  /** Fixed port, for a person to open. */
  apiPort?: number;
  env?: Record<string, string>;
  user?: { username: string; password: string; displayName: string; language: "en" | "fr" };
}

/** How to stop each stack that was begun. */
const running = new Set<() => Promise<void>>();

/** Stop every stack, one still starting included (a hook that timed out). */
export async function stopAllStacks(): Promise<void> {
  await Promise.all([...running].map((stop) => stop()));
}

/**
 * Cleans up once this process is gone, however it went: Ctrl+C, a kill, a crash.
 * It waits for the end of its input, which closes with us. A `docker run` can
 * outlive us by a moment, hence the three tries.
 */
function cleanUpAfterUs(dir: string, container: string): ChildProcess {
  const script = `trap '' INT TERM HUP; cat > /dev/null
    pkill -9 -f "$1/dist/index.js"
    for i in 1 2 3; do docker rm -f -v "$2"; sleep 1; done
    rm -rf "$1"`;
  const guard = spawn("sh", ["-c", script, "sh", dir, container], {
    detached: true,
    stdio: ["pipe", "ignore", "ignore"],
  });
  guard.unref();
  (guard.stdin as Socket).unref();
  return guard;
}

export interface Stack {
  container: string;
  api<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /** Same, without throwing on an HTTP error. */
  call(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }>;
  database: string;
  /** InfluxDB line protocol, seconds. */
  write(bucket: string, lines: string[]): Promise<void>;
  /** Run a Flux script to its end. */
  flux(script: string): Promise<string>;
  /** A call to InfluxDB's own API, authenticated. */
  influx(path: string, init?: RequestInit): Promise<Response>;
  /** Stop the server and start it again, on the same data: what an update does. */
  restart(): Promise<void>;
  url: string;
  log: () => string;
  stop(): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });
}

async function until(what: string, ok: () => Promise<boolean>, goOn: () => void): Promise<void> {
  const end = Date.now() + 60_000;
  while (Date.now() < end) {
    goOn();
    if (await ok().catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`${what} did not start within 60 s`);
}

export async function startStack(options: StackOptions = {}): Promise<Stack> {
  if (!existsSync(join(ROOT, "dist/index.js"))) {
    throw new Error("Build the server first: npm run build");
  }

  const dir = mkdtempSync(join(tmpdir(), "sowel-e2e-"));
  const database = join(dir, "data/sowel.db");

  const influxPort = await freePort();
  const apiPort = options.apiPort ?? (await freePort());
  const container = `sowel-e2e-influx-${randomUUID()}`;
  let server: ChildProcess | null = null;
  let output = "";
  let stopped = false;
  const goOn = () => {
    if (stopped) throw new Error("stopped while starting");
  };

  const stopServer = async () => {
    const child = server;
    server = null;
    if (!child || child.exitCode !== null) return;
    const gone = new Promise((r) => child.once("exit", r));
    child.kill("SIGTERM");
    await Promise.race([gone, sleep(8000).then(() => child.kill("SIGKILL"))]);
  };

  const guard = cleanUpAfterUs(dir, container);
  const stop = async () => {
    stopped = true;
    running.delete(stop);
    await stopServer();
    try {
      // -v: the image declares two volumes, and each run would leave them.
      execFileSync("docker", ["rm", "-f", "-v", container], { stdio: "ignore" });
    } catch {
      // never started
    }
    rmSync(dir, { recursive: true, force: true });
    guard.stdin!.end();
  };
  running.add(stop);

  try {
    mkdirSync(join(dir, "data"));
    mkdirSync(join(dir, "plugins"));
    copyFileSync(join(ROOT, "package.json"), join(dir, "package.json"));
    // A copy: the server finds its UI and its migrations beside `dist/`.
    cpSync(join(ROOT, "dist"), join(dir, "dist"), { recursive: true });
    cpSync(join(ROOT, "migrations"), join(dir, "migrations"), { recursive: true });
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
    if (options.ui) cpSync(options.ui, join(dir, "ui-dist"), { recursive: true });

    goOn();
    execFileSync(
      "docker",
      [
        ...["run", "-d", "--rm", "--name", container],
        ...["-p", `127.0.0.1:${influxPort}:8086`],
        ...["-e", "DOCKER_INFLUXDB_INIT_MODE=setup"],
        ...["-e", "DOCKER_INFLUXDB_INIT_USERNAME=e2e"],
        ...["-e", "DOCKER_INFLUXDB_INIT_PASSWORD=e2e-password"],
        ...["-e", `DOCKER_INFLUXDB_INIT_ORG=${ORG}`],
        ...["-e", "DOCKER_INFLUXDB_INIT_BUCKET=sowel"],
        ...["-e", `DOCKER_INFLUXDB_INIT_ADMIN_TOKEN=${TOKEN}`],
        IMAGE,
      ],
      { stdio: "ignore" },
    );
    const influxUrl = `http://127.0.0.1:${influxPort}`;
    const influx = (path: string, init: RequestInit = {}) =>
      fetch(influxUrl + path, {
        ...init,
        headers: { Authorization: `Token ${TOKEN}`, ...(init.headers as object) },
      });
    await until(
      "InfluxDB",
      async () => {
        const r = await influx(`/api/v2/buckets?org=${ORG}`);
        return r.ok && ((await r.json()) as { buckets: unknown[] }).buckets.length > 0;
      },
      goOn,
    );

    const url = `http://127.0.0.1:${apiPort}`;
    const startServer = async () => {
      goOn();
      server = spawn(process.execPath, [join(dir, "dist/index.js")], {
        cwd: dir,
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          NODE_ENV: "production",
          LOG_LEVEL: "warn",
          TZ: process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          SQLITE_PATH: database,
          API_PORT: String(apiPort),
          API_HOST: "127.0.0.1",
          INFLUX_URL: influxUrl,
          INFLUX_TOKEN: TOKEN,
          INFLUX_ORG: ORG,
          INFLUX_BUCKET: "sowel",
          ...options.env,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      server.stdout!.on("data", (d) => (output += String(d)));
      server.stderr!.on("data", (d) => (output += String(d)));
      await until("Sowel", async () => (await fetch(`${url}/api/v1/auth/status`)).ok, goOn).catch(
        (err) => {
          throw new Error(`${String(err)}\n${output.slice(-3000)}`);
        },
      );
    };
    await startServer();
    if (options.packages?.length) {
      // Installed as a restore would leave them: the files and their row.
      await stopServer();
      const db = new Database(database);
      for (const from of options.packages) {
        const manifest = readFileSync(join(from, "manifest.json"), "utf8");
        const { id, version, type } = JSON.parse(manifest) as Record<string, string>;
        cpSync(from, join(dir, "plugins", id!), { recursive: true });
        db.prepare("INSERT INTO plugins (id, version, manifest, type) VALUES (?, ?, ?, ?)").run(
          id,
          version,
          manifest,
          type,
        );
      }
      db.close();
      await startServer();
    }

    let token = "";
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`${url}/api/v1${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      return { status: r.status, body: text ? (JSON.parse(text) as unknown) : null };
    };
    const api = async <T>(method: string, path: string, body?: unknown) => {
      const r = await call(method, path, body);
      if (r.status >= 400) {
        throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`);
      }
      return r.body as T;
    };
    const user = options.user ?? {
      username: "e2e",
      password: "e2e-Password-1",
      displayName: "E2E",
      language: "en",
    };
    const session = await api<{ accessToken: string }>("POST", "/auth/setup", user);
    token = session.accessToken;

    // The energy buckets are created by the server a moment after it answers.
    await until(
      "the energy buckets",
      async () => {
        const r = await influx(`/api/v2/buckets?org=${ORG}&name=sowel-energy-daily`);
        return r.ok && ((await r.json()) as { buckets: unknown[] }).buckets.length === 1;
      },
      goOn,
    );

    goOn();
    return {
      container,
      url,
      database,
      api,
      call,
      log: () => output,
      influx,
      restart: async () => {
        await stopServer();
        await startServer();
      },
      write: async (bucket, lines) => {
        for (let i = 0; i < lines.length; i += 20_000) {
          const r = await influx(`/api/v2/write?org=${ORG}&bucket=${bucket}&precision=s`, {
            method: "POST",
            body: lines.slice(i, i + 20_000).join("\n"),
          });
          if (!r.ok) throw new Error(`InfluxDB write: ${r.status} ${await r.text()}`);
        }
      },
      flux: async (script) => {
        const r = await influx(`/api/v2/query?org=${ORG}`, {
          method: "POST",
          headers: { "Content-Type": "application/vnd.flux", Accept: "application/csv" },
          body: script,
        });
        const text = await r.text();
        if (!r.ok || text.includes(",error,")) throw new Error(`Flux: ${text.slice(0, 500)}`);
        return text;
      },
      stop,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}
