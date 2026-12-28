/**
 * The upgrade trial: a house lived on the last release, then on this version,
 * then on the release again. See `README.md`.
 */
import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import bcrypt from "bcrypt";
import Database from "better-sqlite3";
import { soliteBox } from "./box.js";
import { CACHE, latestRelease, ROOT, versionAt } from "./build.js";
import { compare, describe, readExpected, type Verdict } from "./compare.js";
import { type DayRecord, liveOneDay } from "./day.js";
import { fleetOf, type TrialDevice } from "./fleet.js";
import { buildHouse } from "./house.js";
import { publishedRecipes } from "./packages.js";
import { PORTS, Sowel, USER } from "./sowel.js";
import { type FakeBroker, fakeBroker, type FakeInflux, fakeInflux } from "./stand-ins.js";

const { values: options } = parseArgs({
  options: {
    old: { type: "string" },
    new: { type: "string", default: ROOT },
    db: { type: "string" },
    expected: { type: "string", default: join(import.meta.dirname, "expected.json") },
    report: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});

const started = Date.now();
const say = (text: string) =>
  console.log(`[${String(Math.round((Date.now() - started) / 1000)).padStart(3)} s] ${text}`);

/** A Monday to come, when the house is built. */
const monday = new Date();
monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7) + 7);

/** Built in the evening, then lived in from ten in the morning, at the same hour for each version. */
function dayNumber(n: number): Date {
  const day = new Date(monday);
  day.setDate(day.getDate() + n);
  day.setHours(n === 0 ? 18 : 10, 0, 0, 0);
  return day;
}

function groupBy<T, K>(list: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of list) {
    const group = groups.get(keyOf(item));
    if (group) group.push(item);
    else groups.set(keyOf(item), [item]);
  }
  return groups;
}

/** Put the plugins of the time in the house, as an update leaves them: their files and their row. */
function installPackages(house: string, devices: readonly TrialDevice[], recipes: string[]): void {
  const db = new Database(join(house, "data/sowel.db"));
  const install = (manifest: { id: string; version: string }, type: string) =>
    db
      .prepare(
        `INSERT INTO plugins (id, version, manifest, type) VALUES (?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET version = excluded.version, manifest = excluded.manifest`,
      )
      .run(manifest.id, manifest.version, JSON.stringify(manifest), type);
  const byPlugin = groupBy(devices, (d) => d.plugin);
  for (const [id, fleet] of byPlugin) {
    const dir = join(house, "plugins", id);
    // A plugin asks for the oldest Sowel it knows: it was published before the new one.
    const manifest = {
      id,
      name: id,
      version: "1.0.0",
      description: "Stands for the published plugin",
      icon: "Box",
      repo: `upgrade-trial/${id}`,
      type: "integration",
      sowelVersion: ">=1.0.0",
    };
    mkdirSync(join(dir, "dist"), { recursive: true });
    cpSync(join(import.meta.dirname, "plugin/index.js"), join(dir, "dist/index.js"));
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    writeFileSync(join(dir, "fleet.json"), JSON.stringify(fleet));
    install(manifest, "integration");
  }
  for (const from of recipes) {
    const manifest = JSON.parse(readFileSync(join(from, "manifest.json"), "utf8"));
    cpSync(from, join(house, "plugins", manifest.id), { recursive: true });
    install(manifest, "recipe");
  }
  db.close();
}

/**
 * The devices of a copied database, as their plugins would declare them again:
 * what is stored is what they declared. They report their last values.
 */
function devicesOf(house: string): TrialDevice[] {
  const db = new Database(join(house, "data/sowel.db"), { readonly: true });
  const parse = (text: unknown) => {
    try {
      return typeof text === "string" ? (JSON.parse(text) as unknown) : undefined;
    } catch {
      return text;
    }
  };
  type Row = Record<string, string | number | null>;
  const rows = (sql: string) => db.prepare(sql).all() as Row[];
  const given = (row: Row, columns: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(columns)
        .filter(([column]) => row[column] !== null && row[column] !== undefined)
        .map(([column, key]) => [
          key,
          /^(enum_values|value_on|value_off)$/.test(column) ? parse(row[column]) : row[column],
        ]),
    );
  const data = groupBy(rows("SELECT * FROM device_data"), (r) => r.device_id);
  const orders = groupBy(rows("SELECT * FROM device_orders"), (r) => r.device_id);
  const common = {
    key: "key",
    type: "type",
    category: "category",
    unit: "unit",
    enum_values: "enumValues",
    value_on: "valueOn",
    value_off: "valueOff",
  };
  const devices = rows("SELECT * FROM devices WHERE integration_id != 'solite'").map((d) => {
    const readings = data.get(d.id) ?? [];
    const last = Object.fromEntries(
      readings.map((r) => [r.key, parse(r.value)]).filter(([, v]) => v !== null && v !== undefined),
    ) as Record<string, unknown>;
    return {
      plugin: String(d.integration_id),
      name: String(d.source_device_id),
      ...(d.model !== null && { model: String(d.model) }),
      ...(d.ieee_address && { ieeeAddress: String(d.ieee_address) }),
      data: readings.map((r) => given(r, common)),
      orders: (orders.get(d.id) ?? []).map((o) =>
        given(o, { ...common, min_value: "min", max_value: "max", step: "step" }),
      ),
      on: last,
      off: {},
    } as unknown as TrialDevice;
  });
  db.close();
  return devices;
}

/** A copied database has its own accounts: the trial adds itself one. */
function addAccount(house: string): void {
  const db = new Database(join(house, "data/sowel.db"));
  db.prepare("DELETE FROM users WHERE username = ?").run(USER.username);
  db.prepare(
    "INSERT INTO users (id, username, display_name, password_hash, role) VALUES (?, ?, ?, ?, 'admin')",
  ).run(randomUUID(), USER.username, "Trial", bcrypt.hashSync(USER.password, 4));
  db.close();
}

const oldRoot = versionAt(options.old ?? latestRelease());
const newRoot = versionAt(options.new);
const versionOf = (root: string) =>
  (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;
const expected = readExpected(options.expected, versionOf(oldRoot));

/** What to close at the end, whatever happened. */
const cleanups: (() => unknown)[] = [];

/** A copy of the house with its own surroundings: two of them live side by side. */
class Place {
  sowel?: Sowel;

  private constructor(
    readonly dir: string,
    private readonly influx: FakeInflux,
    private readonly broker: FakeBroker,
    readonly box: Awaited<ReturnType<typeof soliteBox>>,
  ) {
    cleanups.push(
      () => influx.close(),
      () => broker.close(),
      () => box.stop(),
    );
  }

  static async in(dir: string): Promise<Place> {
    const [influx, broker, box] = await Promise.all([
      fakeInflux(),
      fakeBroker(),
      soliteBox(oldRoot),
    ]);
    return new Place(dir, influx, broker, box);
  }

  async copy(name: string): Promise<Place> {
    const dir = join(this.dir, "..", name);
    cpSync(this.dir, dir, { recursive: true });
    const copy = await Place.in(dir);
    // The box knows the Sowel it is attached to by its token.
    Object.assign(copy.box, { token: this.box.currentToken });
    return copy;
  }

  async start(root: string, day: number): Promise<Sowel> {
    this.sowel = await Sowel.start({
      root,
      house: this.dir,
      at: dayNumber(day),
      ports: {
        [PORTS.influx]: this.influx.port,
        [PORTS.broker]: this.broker.port,
        [PORTS.box]: Number(new URL(this.box.address).port),
      },
    });
    await this.sowel.signIn();
    return this.sowel;
  }

  async live(root: string, day: number): Promise<DayRecord> {
    const sowel = await this.start(root, day);
    if (!options.db) await annexIsBack(sowel);
    const record = await liveOneDay(sowel, {
      influx: this.influx,
      broker: this.broker,
      boxOrders: () =>
        this.box.orders.map(
          (o) => `the Solite box: ${o.equipmentId}.${o.alias}=${JSON.stringify(o.value)}`,
        ),
    });
    if (!sowel.blocked.has("raw.githubusercontent.com")) {
      throw new Error("The guard saw nothing go out: it is not in place");
    }
    return record;
  }
}

async function annexIsBack(sowel: Sowel): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const [annex] = await sowel.api<{ status: string }[]>("GET", "/annexes");
    const mirrored = await sowel.api<{ type: string }[]>("GET", "/equipments?type=awning");
    if (annex?.status === "connected" && mirrored.some((e) => "annexId" in e)) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("The Solite box did not come back");
}

async function copyDatabase(place: Place, from: string, recipes: string[]): Promise<void> {
  // SQLite writes beside a file it only reads: the one given is copied, never opened.
  const copy = join(place.dir, "data/sowel.db");
  cpSync(resolve(from), copy);
  if (existsSync(`${from}-wal`)) cpSync(`${resolve(from)}-wal`, `${copy}-wal`);
  addAccount(place.dir);
  // The old version may have migrations of its own to run first.
  await (await place.start(oldRoot, 0)).stop();
  const devices = devicesOf(place.dir);
  installPackages(place.dir, devices, recipes);
  say(`Copied the database: ${devices.length} devices, their plugins replaced by stand-ins`);
}

async function build(place: Place, recipes: string[]): Promise<void> {
  await (await place.start(oldRoot, 0)).stop();
  const fleet = await fleetOf(oldRoot);
  installPackages(place.dir, fleet.devices, recipes);
  const sowel = await place.start(oldRoot, 0);
  await sowel.tell({ declare: true });
  await sowel.tell({ report: "off" });
  const recipeIds = recipes.map(
    (dir) => (JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { id: string }).id,
  );
  const { refused, untested } = await buildHouse(sowel, fleet, recipeIds, place.box.code);
  await annexIsBack(sowel);
  await sowel.settled();
  await sowel.stop();
  if (refused.length > 0) {
    throw new Error(`Not built:\n${refused.map((r) => `  ${r.what}: ${r.why}`).join("\n")}`);
  }
  notTested.push(...untested.map((u) => `${u.what}: ${u.why}`));
  const types = new Set(fleet.equipments.map((e) => e.type)).size;
  say(
    `Built: ${fleet.devices.length} devices, ${fleet.equipments.length} equipments of ${types} types`,
  );
}

function show(title: string, { differences, notes, compared }: Verdict): void {
  say(
    `${title}: ${compared} facts compared, ${differences.length} differences, ${notes.length} notes`,
  );
  if (differences.length > 0) console.log(describe(differences));
}

/** What the trial could not try. It fails nothing: it is told at the end, and as a warning in CI. */
const notTested: string[] = [];

const trial = mkdtempSync(join(tmpdir(), "sowel-upgrade-"));

/** Nothing is left behind, a copied database least of all: one step that fails stops no other. */
async function leave(): Promise<void> {
  const failed = (await Promise.allSettled([Sowel.stopAll(), ...cleanups.map(async (c) => c())]))
    .filter((r) => r.status === "rejected")
    .map((r) => r.reason as unknown);
  if (options.keep) say(`The houses are kept in ${trial}`);
  else rmSync(trial, { recursive: true, force: true });
  if (failed.length > 0) console.error("Not closed properly:", ...failed);
}

// Ctrl-C reaches it twice, from the terminal and from tsx: the second one changes nothing.
let leaving = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    if (leaving) return;
    leaving = true;
    say(`${signal}: leaving`);
    void leave().finally(() => process.exit(1));
  });
}

try {
  say(`From ${versionOf(oldRoot)} (${oldRoot})\n        to ${versionOf(newRoot)} (${newRoot})`);
  const recipes = await publishedRecipes(oldRoot, join(CACHE, "packages"));
  const dir = join(trial, "house");
  mkdirSync(join(dir, "data"), { recursive: true });
  mkdirSync(join(dir, "plugins"));
  const place = await Place.in(dir);
  if (options.db) await copyDatabase(place, options.db, recipes);
  else await build(place, recipes);

  // The same house twice, the same two days: one updates, the other never does.
  const updating = await place.copy("updating");
  const staying = await place.copy("staying");
  const [before, after] = await Promise.all([staying.live(oldRoot, 1), updating.live(newRoot, 1)]);
  const updated = compare(before, after, expected);
  show("After the update", updated);
  for (const { kind, from, to } of updated.unmet) {
    notTested.push(`${kind} ${from} -> ${to}: the house has none`);
  }
  const [next, back] = await Promise.all([staying.live(oldRoot, 2), updating.live(oldRoot, 2)]);
  const again = compare(next, back, expected, { back: true });
  show("Back on the old version", again);

  const report = resolve(options.report ?? join(CACHE, "report.json"));
  mkdirSync(join(report, ".."), { recursive: true });
  const plain = (record: DayRecord) => Object.fromEntries(record);
  writeFileSync(
    report,
    JSON.stringify({ updated, again, before: plain(before), after: plain(after) }, null, 1),
  );
  say(`Everything is in ${report}`);
  const warning = process.env.GITHUB_ACTIONS ? "::warning title=Upgrade trial::" : "  ";
  for (const what of notTested) console.log(`${warning}NOT TESTED: ${what}`);
  if (updated.differences.length + again.differences.length > 0) {
    say(`On purpose? Say so in ${options.expected}. Otherwise an installation would see it.`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await leave();
}
