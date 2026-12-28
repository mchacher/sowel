import type { ServiceCatalogEntry, ServiceManifest } from "../shared/types.js";
import { OFFICIAL_OWNERS } from "../packages/registry-types.js";
import { placeholdersOf } from "./templates.js";

/** Linux capabilities a manifest may ask for (FR3). Everything is dropped otherwise. */
export const ALLOWED_CAPABILITIES = ["CHOWN", "SETUID", "SETGID", "NET_BIND_SERVICE"] as const;
export const REQUIRED_ARCHITECTURES = ["amd64", "arm64"] as const;
export const MAX_MEMORY_MB = 2048;

/** Paths no volume or file may sit on: the kernel's, and the Docker socket's. */
const FORBIDDEN_PATHS = ["/proc", "/sys", "/dev", "/run", "/var/run"];
const ID = /^[a-z][a-z0-9-]{0,39}$/;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const IMAGE_ORIGIN = /^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const IMAGE = /^[a-z0-9.-]+(:\d+)?(\/[a-z0-9._-]+)+$/;
const VERSION = /^\d+\.\d+\.\d+$/;

type Json = Record<string, unknown>;

/** Collects every problem, so a catalog author fixes them in one go. */
class Check {
  readonly errors: string[] = [];

  fail(where: string, message: string): void {
    this.errors.push(`${where}: ${message}`);
  }

  /** An object whose keys are all known. Anything else is refused (allowlist). */
  object(value: unknown, where: string, allowed: string[]): value is Json {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      this.fail(where, "must be an object");
      return false;
    }
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) this.fail(where, `"${key}" is not allowed`);
    }
    return true;
  }

  list(value: unknown, where: string): unknown[] {
    if (Array.isArray(value)) return value;
    this.fail(where, "must be a list");
    return [];
  }

  text(value: unknown, where: string, pattern?: RegExp): value is string {
    if (typeof value !== "string" || value === "") {
      this.fail(where, "must be a non-empty text");
      return false;
    }
    if (pattern && !pattern.test(value)) {
      this.fail(where, `"${value}" is not valid`);
      return false;
    }
    return true;
  }

  localized(value: unknown, where: string): void {
    if (!this.object(value, where, ["en", "fr"])) return;
    this.text(value.en, `${where}.en`);
    this.text(value.fr, `${where}.fr`);
  }

  bool(value: unknown, where: string): value is boolean {
    if (typeof value === "boolean") return true;
    this.fail(where, "must be true or false");
    return false;
  }

  integer(value: unknown, where: string, min: number, max: number): value is number {
    if (Number.isInteger(value) && (value as number) >= min && (value as number) <= max) {
      return true;
    }
    this.fail(where, `must be a whole number between ${min} and ${max}`);
    return false;
  }

  path(value: unknown, where: string): value is string {
    if (!this.text(value, where)) return false;
    const clean =
      /^(\/[A-Za-z0-9._-]+)+$/.test(value) &&
      !value.split("/").some((part) => part === "." || part === "..");
    if (!clean || FORBIDDEN_PATHS.some((p) => value === p || value.startsWith(`${p}/`))) {
      this.fail(where, `path "${value}" is not allowed`);
      return false;
    }
    return true;
  }

  unique(keys: string[], where: string): void {
    const doubles = keys.filter((key, i) => keys.indexOf(key) !== i);
    if (doubles.length > 0) this.fail(where, `"${doubles[0]}" is declared twice`);
  }
}

const isInside = (path: string, parent: string): boolean =>
  path === parent || path.startsWith(`${parent}/`);

function checkManifest(check: Check, value: unknown): void {
  const m = "manifest";
  const allowed = [
    "user",
    "capabilities",
    "memoryMb",
    "network",
    "multiple",
    "volumes",
    "ports",
    "env",
    "files",
    "inputs",
    "secrets",
    "requires",
    "provides",
    "health",
    "backup",
    "preciousData",
    "sowelApi",
    "ui",
  ];
  if (!check.object(value, m, allowed)) return;

  if (value.user !== undefined) check.text(value.user, `${m}.user`, /^\d+:\d+$/);
  for (const cap of check.list(value.capabilities ?? [], `${m}.capabilities`)) {
    if (!(ALLOWED_CAPABILITIES as readonly unknown[]).includes(cap)) {
      check.fail(`${m}.capabilities`, `"${String(cap)}" is not allowed`);
    }
  }
  check.integer(value.memoryMb, `${m}.memoryMb`, 16, MAX_MEMORY_MB);
  if (value.network !== "sowel" && value.network !== "host") {
    check.fail(`${m}.network`, 'must be "sowel" or "host"');
  }
  check.bool(value.multiple, `${m}.multiple`);
  if (value.preciousData !== undefined) check.bool(value.preciousData, `${m}.preciousData`);
  if (value.sowelApi !== undefined) check.bool(value.sowelApi, `${m}.sowelApi`);

  // Every placeholder a template may use, collected as the manifest declares it.
  const known = new Set(["instance.id", "instance.name"]);
  if (value.sowelApi === true) known.add("sowel.url").add("sowel.token");

  const volumePaths: string[] = [];
  const volumeNames: string[] = [];
  check.list(value.volumes, `${m}.volumes`).forEach((volume, i) => {
    const where = `${m}.volumes[${i}]`;
    if (!check.object(volume, where, ["name", "path"])) return;
    if (check.text(volume.name, `${where}.name`, ID)) volumeNames.push(volume.name);
    if (check.path(volume.path, `${where}.path`)) volumePaths.push(volume.path);
  });
  check.unique(volumeNames, `${m}.volumes`);
  check.unique(volumePaths, `${m}.volumes`);

  const inputs = new Map<string, unknown>();
  const inputKeys: string[] = [];
  check.list(value.inputs, `${m}.inputs`).forEach((input, i) => {
    const where = `${m}.inputs[${i}]`;
    const fields = [
      "key",
      "type",
      "label",
      "help",
      "default",
      "required",
      "unique",
      "pattern",
      "options",
    ];
    if (!check.object(input, where, fields)) return;
    if (!check.text(input.key, `${where}.key`, KEY)) return;
    inputs.set(input.key, input.type);
    inputKeys.push(input.key);
    known.add(`inputs.${input.key}`);
    check.localized(input.label, `${where}.label`);
    if (input.help !== undefined) check.localized(input.help, `${where}.help`);
    if (input.required !== undefined) check.bool(input.required, `${where}.required`);
    if (input.unique !== undefined) check.bool(input.unique, `${where}.unique`);
    if (!["text", "toggle", "choice", "serial"].includes(input.type as string)) {
      check.fail(`${where}.type`, `"${String(input.type)}" is not allowed`);
    }
    if (input.default !== undefined) {
      const expected = input.type === "toggle" ? "boolean" : "string";
      if (typeof input.default !== expected) check.fail(`${where}.default`, `must be ${expected}`);
      // The device is the admin's choice alone (FR3): no entry may preselect one.
      if (input.type === "serial") check.fail(`${where}.default`, "is not allowed for a device");
    }
    if (input.pattern !== undefined && check.text(input.pattern, `${where}.pattern`)) {
      try {
        new RegExp(input.pattern);
      } catch {
        check.fail(`${where}.pattern`, "is not a regular expression");
      }
    }
    if (input.type === "choice") {
      const options = check.list(input.options, `${where}.options`);
      options.forEach((option, j) => {
        if (!check.object(option, `${where}.options[${j}]`, ["value", "label"])) return;
        if (typeof option.value !== "string") {
          check.fail(`${where}.options[${j}].value`, "must be a text");
        }
        check.localized(option.label, `${where}.options[${j}].label`);
      });
    }
  });
  check.unique(inputKeys, `${m}.inputs`);

  const ports = new Set<number>();
  check.list(value.ports, `${m}.ports`).forEach((port, i) => {
    const where = `${m}.ports[${i}]`;
    if (!check.object(port, where, ["port", "protocol", "publish"])) return;
    if (check.integer(port.port, `${where}.port`, 1, 65535)) {
      ports.add(port.port);
      known.add(`instance.address.${port.port}`);
    }
    if (port.protocol !== "tcp" && port.protocol !== "udp") {
      check.fail(`${where}.protocol`, 'must be "tcp" or "udp"');
    }
    if (port.publish === undefined) return;
    if (!check.object(port.publish, `${where}.publish`, ["input", "hostPort"])) return;
    check.integer(port.publish.hostPort, `${where}.publish.hostPort`, 1024, 65535);
    if (inputs.get(port.publish.input as string) !== "toggle") {
      check.fail(`${where}.publish.input`, "must name a toggle input");
    }
  });

  const secrets: string[] = [];
  check.list(value.secrets, `${m}.secrets`).forEach((secret, i) => {
    const where = `${m}.secrets[${i}]`;
    if (!check.object(secret, where, ["key", "hash"])) return;
    if (!check.text(secret.key, `${where}.key`, KEY)) return;
    secrets.push(secret.key);
    known.add(`secrets.${secret.key}`);
    if (secret.hash === undefined) return;
    if (secret.hash !== "mosquitto") check.fail(`${where}.hash`, "is not a known format");
    known.add(`secrets.${secret.key}.hash`);
  });
  check.unique(secrets, `${m}.secrets`);

  check.list(value.requires, `${m}.requires`).forEach((need, i) => {
    const where = `${m}.requires[${i}]`;
    if (!check.object(need, where, ["capability", "fields"])) return;
    if (!check.text(need.capability, `${where}.capability`, ID)) return;
    const capability = need.capability;
    check.list(need.fields, `${where}.fields`).forEach((field, j) => {
      const at = `${where}.fields[${j}]`;
      if (!check.object(field, at, ["key", "label", "secret", "required"])) return;
      if (!check.text(field.key, `${at}.key`, KEY)) return;
      check.localized(field.label, `${at}.label`);
      if (field.secret !== undefined) check.bool(field.secret, `${at}.secret`);
      if (field.required !== undefined) check.bool(field.required, `${at}.required`);
      known.add(`requires.${capability}.${field.key}`);
    });
  });

  // ── Everything below may use placeholders ──
  const template = (text: unknown, where: string, sowelAllowed = true): void => {
    if (typeof text !== "string") {
      check.fail(where, "must be a text");
      return;
    }
    for (const name of placeholdersOf(text)) {
      if (!sowelAllowed && name.startsWith("sowel.")) {
        // `provides` is read by Sowel and by plugins, outside any container: no address to give.
        check.fail(where, `{{${name}}} is only for env and files, not for provides`);
      } else if (!known.has(name)) check.fail(where, `unknown placeholder {{${name}}}`);
    }
  };

  if (typeof value.env !== "object" || value.env === null || Array.isArray(value.env)) {
    check.fail(`${m}.env`, "must be an object");
  } else {
    for (const [name, text] of Object.entries(value.env)) {
      if (!ENV_NAME.test(name)) check.fail(`${m}.env`, `"${name}" is not valid`);
      template(text, `${m}.env.${name}`);
    }
  }

  check.list(value.files, `${m}.files`).forEach((file, i) => {
    const where = `${m}.files[${i}]`;
    if (!check.object(file, where, ["path", "mode", "content", "when"])) return;
    if (file.when !== undefined && check.object(file.when, `${where}.when`, ["input", "is"])) {
      check.bool(file.when.is, `${where}.when.is`);
      if (inputs.get(file.when.input as string) !== "toggle") {
        check.fail(`${where}.when.input`, "must be a toggle of this service");
      }
    }
    if (file.mode !== "managed" && file.mode !== "seed") {
      check.fail(`${where}.mode`, 'must be "managed" or "seed"');
    }
    if (check.path(file.path, `${where}.path`)) {
      const path = file.path;
      // A seed file outside a volume would be lost at the first recreate.
      if (file.mode === "seed" && !volumePaths.some((v) => isInside(path, v))) {
        check.fail(`${where}.path`, "a seed file must sit in a volume");
      }
    }
    template(file.content, `${where}.content`);
  });

  const provided: string[] = [];
  check.list(value.provides, `${m}.provides`).forEach((provide, i) => {
    const where = `${m}.provides[${i}]`;
    if (!check.object(provide, where, ["capability", "values"])) return;
    if (check.text(provide.capability, `${where}.capability`, ID)) {
      provided.push(provide.capability);
    }
    const values = provide.values;
    if (typeof values !== "object" || values === null || Array.isArray(values)) {
      check.fail(`${where}.values`, "must be an object");
      return;
    }
    for (const [key, text] of Object.entries(values)) {
      if (!KEY.test(key)) check.fail(`${where}.values`, `"${key}" is not valid`);
      template(text, `${where}.values.${key}`, false);
    }
  });
  check.unique(provided, `${m}.provides`);

  const health = value.health;
  if (check.object(health, `${m}.health`, ["type", "port", "path", "command", "startTimeoutS"])) {
    check.integer(health.startTimeoutS, `${m}.health.startTimeoutS`, 5, 600);
    if (health.type === "tcp" || health.type === "http") {
      check.integer(health.port, `${m}.health.port`, 1, 65535);
      // It ends up in a command line of the container.
      if (health.type === "http") {
        check.text(health.path, `${m}.health.path`, /^\/[A-Za-z0-9/._-]*$/);
      }
    } else if (health.type === "command") {
      const command = check.list(health.command, `${m}.health.command`);
      if (command.length === 0) check.fail(`${m}.health.command`, "must not be empty");
      command.forEach((part, i) => check.text(part, `${m}.health.command[${i}]`));
    } else {
      check.fail(`${m}.health.type`, 'must be "tcp", "http" or "command"');
    }
  }

  if (value.backup !== false) {
    if (check.object(value.backup, `${m}.backup`, ["paths", "exclude"])) {
      for (const key of ["paths", "exclude"] as const) {
        check.list(value.backup[key], `${m}.backup.${key}`).forEach((path, i) => {
          const where = `${m}.backup.${key}[${i}]`;
          if (!check.path(path, where)) return;
          if (!volumePaths.some((v) => isInside(path, v))) {
            check.fail(where, "must sit in a volume");
          }
        });
      }
    }
  }

  const ui = value.ui;
  if (
    ui !== undefined &&
    check.object(ui, `${m}.ui`, ["port", "path", "websocket", "tokenSecret", "imageOrigins"])
  ) {
    if (check.integer(ui.port, `${m}.ui.port`, 1, 65535) && !ports.has(ui.port)) {
      check.fail(`${m}.ui.port`, "is not a declared port");
    }
    check.text(ui.path, `${m}.ui.path`, /^\/([A-Za-z0-9._-]+\/)*$/);
    check.bool(ui.websocket, `${m}.ui.websocket`);
    if (ui.tokenSecret !== undefined && !secrets.includes(ui.tokenSecret as string)) {
      check.fail(`${m}.ui.tokenSecret`, "is not a declared secret");
    }
    // Goes as is in a Content-Security-Policy: whole sites named in full.
    check
      .list(ui.imageOrigins ?? [], `${m}.ui.imageOrigins`)
      .forEach((origin, i) => check.text(origin, `${m}.ui.imageOrigins[${i}]`, IMAGE_ORIGIN));
  }
}

/** Problems of a manifest against the allowlist of FR3; empty when it is fine. */
export function validateManifest(manifest: unknown): string[] {
  const check = new Check();
  checkManifest(check, manifest);
  return check.errors;
}

/** Problems of a whole catalog entry, its manifest included. */
export function validateCatalogEntry(entry: unknown): string[] {
  const check = new Check();
  const allowed = [
    "id",
    "name",
    "description",
    "icon",
    "version",
    "upstreamVersion",
    "image",
    "digest",
    "architectures",
    "sowelVersion",
    "owner",
    "documentation",
    "changelog",
    "manifest",
  ];
  if (!check.object(entry, "entry", allowed)) return check.errors;

  check.text(entry.id, "id", ID);
  check.text(entry.name, "name");
  check.localized(entry.description, "description");
  check.text(entry.icon, "icon");
  check.text(entry.version, "version", VERSION);
  check.text(entry.upstreamVersion, "upstreamVersion");
  check.text(entry.image, "image", IMAGE);
  check.text(entry.digest, "digest", DIGEST);
  if (entry.sowelVersion !== undefined) {
    check.text(entry.sowelVersion, "sowelVersion", /^(>=)?\d+\.\d+\.\d+$/);
  }
  check.text(entry.documentation, "documentation", /^https:\/\//);
  check.text(entry.changelog, "changelog", /^https:\/\//);
  const architectures = check.list(entry.architectures, "architectures");
  for (const arch of REQUIRED_ARCHITECTURES) {
    if (!architectures.includes(arch)) check.fail("architectures", `"${arch}" is missing`);
  }
  if (!(OFFICIAL_OWNERS as readonly unknown[]).includes(entry.owner)) {
    check.fail("owner", `"${String(entry.owner)}" is not an official owner`);
  }
  checkManifest(check, entry.manifest);
  return check.errors;
}

/** The reference Docker pulls and runs: always the digest, never a tag. */
export function imageRef(entry: Pick<ServiceCatalogEntry, "image">, digest: string): string {
  return `${entry.image}@${digest}`;
}

export type { ServiceCatalogEntry, ServiceManifest };
