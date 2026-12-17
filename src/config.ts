import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, join, resolve } from "node:path";
import { config as dotenvConfig } from "dotenv";
import type { AppConfig } from "./shared/types.js";

// `quiet` so dotenv stays silent on load. Since v17 it defaults to printing a
// banner on stdout, and it does so even when there is no .env file to read,
// which is the production case (.env is dockerignored). Production logs are
// newline-delimited JSON on stdout, so that banner is the one line in the
// stream that will not parse.
dotenvConfig({ quiet: true });

function env(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function envInt(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined) return fallback;
  const parsed = parseInt(raw, 10);
  if (isNaN(parsed)) {
    throw new Error(`Environment variable ${key} must be a number, got: ${raw}`);
  }
  return parsed;
}

/**
 * Spec 124 — Strict boolean parser.
 *
 * Only known truthy literals trip the flag: `1`, `true`, `yes` (case
 * insensitive, whitespace tolerated). Everything else — including
 * undefined, empty string, `0`, `false`, and typos like `on` — is
 * treated as false. Failing safe in the false direction is
 * deliberate: missing a shadow-mode opt-in is recoverable; flipping
 * it on accidentally is not.
 */
function envBool(key: string, fallback = false): boolean {
  const raw = process.env[key];
  if (raw === undefined) return fallback;
  const v = raw.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/**
 * Resolve or auto-generate the JWT secret.
 * Priority: JWT_SECRET env var > persisted file > generate new.
 */
function resolveJwtSecret(dataDir: string): string {
  const fromEnv = process.env["JWT_SECRET"];
  if (fromEnv) return fromEnv;

  const secretPath = resolve(dataDir, ".jwt-secret");
  if (existsSync(secretPath)) {
    return readFileSync(secretPath, "utf-8").trim();
  }

  // First launch — generate and persist
  mkdirSync(dataDir, { recursive: true });
  const secret = randomBytes(32).toString("hex");
  writeFileSync(secretPath, secret, { mode: 0o600 });
  return secret;
}

/**
 * Default InfluxDB admin token — matches DOCKER_INFLUXDB_INIT_ADMIN_TOKEN
 * in docker-compose.yml. On a fresh install, both InfluxDB and Sowel use
 * this token out of the box. Override with INFLUX_TOKEN env var or
 * data/.influx-token file for custom setups.
 */
const DEFAULT_INFLUX_TOKEN = "REDACTED_INFLUXDB_TOKEN";

/**
 * Resolve the InfluxDB token.
 * Priority: INFLUX_TOKEN env var > persisted file > default (docker-compose token).
 */
function resolveInfluxToken(dataDir: string): string {
  const fromEnv = process.env["INFLUX_TOKEN"];
  if (fromEnv) return fromEnv;

  const tokenPath = resolve(dataDir, ".influx-token");
  if (existsSync(tokenPath)) {
    return readFileSync(tokenPath, "utf-8").trim();
  }

  return DEFAULT_INFLUX_TOKEN;
}

/**
 * Issue #1302 — parse SOWEL_TRUSTED_PROXIES (comma-separated IPs or CIDRs).
 *
 * Validated here, at the very start of boot, because Fastify would otherwise
 * throw a bare `invalid IP address: …` from inside createServer, after the
 * plugins have started, and a restart loop would never name the setting.
 * Hostnames are refused on purpose: the list is matched against socket
 * addresses, so a name could never match anyway.
 */
export function parseTrustedProxies(raw: string): string[] {
  const entries = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const entry of entries) {
    const [addr, prefix, extra] = entry.split("/");
    const family = isIP(addr ?? "");
    const max = family === 4 ? 32 : 128;
    const prefixOk = prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= max);
    if (family === 0 || extra !== undefined || !prefixOk) {
      throw new Error(
        `SOWEL_TRUSTED_PROXIES: invalid entry "${entry}" (expected an IP address or a CIDR range such as 172.18.0.1 or 10.0.0.0/8)`,
      );
    }
  }
  return entries;
}

export function loadConfig(): AppConfig {
  const sqlitePath = env("SQLITE_PATH", "./data/sowel.db");
  const dataDir = dirname(resolve(sqlitePath));

  return {
    sqlite: {
      path: sqlitePath,
    },
    api: {
      port: envInt("API_PORT", 3000),
      host: env("API_HOST", "0.0.0.0"),
      trustedProxies: parseTrustedProxies(env("SOWEL_TRUSTED_PROXIES", "")),
    },
    jwt: {
      secret: resolveJwtSecret(dataDir),
      accessTtl: envInt("JWT_ACCESS_TTL", 900),
      refreshTtl: envInt("JWT_REFRESH_TTL", 2592000),
    },
    log: {
      level: env("LOG_LEVEL", "info"),
    },
    cors: {
      origins: env("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173")
        .split(",")
        .map((s) => s.trim()),
    },
    influx: {
      url: env("INFLUX_URL", "http://localhost:8086"),
      token: resolveInfluxToken(dataDir),
      org: env("INFLUX_ORG", "sowel"),
      bucket: env("INFLUX_BUCKET", "sowel"),
    },
    shadowMode: envBool("SOWEL_SHADOW_MODE"),
    dataDir,
    takeoverConfirmed: envBool("SOWEL_TAKEOVER"),
    matter: {
      port: envInt("SOWEL_MATTER_PORT", 5540),
      storageDir: resolve(env("SOWEL_MATTER_STORAGE", join(dataDir, "matter"))),
    },
  };
}
