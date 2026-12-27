/**
 * A throwaway Sowel: the built server on an empty database, with its own
 * InfluxDB in Docker. Free ports, a temporary folder, nothing kept: it never
 * meets another Sowel of the machine.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const ORG = "sowel";
const TOKEN = "e2e-only-token";
const IMAGE = "influxdb:2.7";

export interface Stack {
  api<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /** Same, without throwing on an HTTP error. */
  call(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }>;
  /** InfluxDB line protocol, seconds. */
  write(bucket: string, lines: string[]): Promise<void>;
  /** Run a Flux script to its end. */
  flux(script: string): Promise<string>;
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

async function until(what: string, ok: () => Promise<boolean>, timeoutMs = 60_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await ok().catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`${what} did not start within ${timeoutMs / 1000} s`);
}

export async function startStack(): Promise<Stack> {
  const entry = join(ROOT, "dist/index.js");
  if (!existsSync(entry)) throw new Error("Build the server first: npm run build");

  const dir = mkdtempSync(join(tmpdir(), "sowel-e2e-"));
  mkdirSync(join(dir, "data"));
  mkdirSync(join(dir, "plugins"));
  copyFileSync(join(ROOT, "package.json"), join(dir, "package.json"));

  const influxPort = await freePort();
  const apiPort = await freePort();
  const container = `sowel-e2e-influx-${process.pid}`;
  let server: ChildProcess | null = null;
  let output = "";

  const stop = async () => {
    if (server && server.exitCode === null) {
      const gone = new Promise((r) => server!.once("exit", r));
      server.kill("SIGTERM");
      await Promise.race([gone, sleep(8000).then(() => server!.kill("SIGKILL"))]);
    }
    try {
      execFileSync("docker", ["rm", "-f", container], { stdio: "ignore" });
    } catch {
      // never started
    }
    rmSync(dir, { recursive: true, force: true });
  };

  try {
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
    await until("InfluxDB", async () => {
      const r = await influx(`/api/v2/buckets?org=${ORG}`);
      return r.ok && ((await r.json()) as { buckets: unknown[] }).buckets.length > 0;
    });

    server = spawn(process.execPath, [entry], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        NODE_ENV: "production",
        LOG_LEVEL: "warn",
        TZ: process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        SQLITE_PATH: join(dir, "data/sowel.db"),
        API_PORT: String(apiPort),
        API_HOST: "127.0.0.1",
        INFLUX_URL: influxUrl,
        INFLUX_TOKEN: TOKEN,
        INFLUX_ORG: ORG,
        INFLUX_BUCKET: "sowel",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout!.on("data", (d) => (output += String(d)));
    server.stderr!.on("data", (d) => (output += String(d)));

    const url = `http://127.0.0.1:${apiPort}`;
    await until("Sowel", async () => (await fetch(`${url}/api/v1/auth/status`)).ok).catch((err) => {
      throw new Error(`${String(err)}\n${output.slice(-3000)}`);
    });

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
    const session = await api<{ accessToken: string }>("POST", "/auth/setup", {
      username: "e2e",
      password: "e2e-Password-1",
      displayName: "E2E",
      language: "en",
    });
    token = session.accessToken;

    // The energy buckets are created by the server a moment after it answers.
    await until("the energy buckets", async () => {
      const r = await influx(`/api/v2/buckets?org=${ORG}&name=sowel-energy-daily`);
      return r.ok && ((await r.json()) as { buckets: unknown[] }).buckets.length === 1;
    });

    return {
      url,
      api,
      call,
      log: () => output,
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
