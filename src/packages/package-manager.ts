import { resolve, relative, sep } from "node:path";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  createWriteStream,
  lstatSync,
  readdirSync,
  readlinkSync,
} from "node:fs";
import { rename } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type {
  ConnectionInfo,
  PluginManifest,
  InstalledPackage,
  PackageType,
  PackageTier,
  PackageSource,
  PluginSource,
  SettingInfo,
} from "../shared/types.js";
import { isNewerVersion, satisfiesMinVersion } from "../shared/version.js";
import {
  type RegistryEntry,
  type RecipeCategory,
  ChecksumMismatchError,
  CommunityPluginConfirmationRequiredError,
  PersonalPluginConfirmationRequiredError,
  RegistryEntryInvalidError,
  ReleaseNotFoundError,
  SowelTooOldError,
  SymlinkInTarballError,
  isOfficial,
  isRecipeCategory,
} from "./registry-types.js";
import { parseConnection } from "./connection-info.js";
import { PersonalSourceManager } from "./personal-sources.js";

const execFile = promisify(execFileCb);

const REGISTRY_URL = "https://raw.githubusercontent.com/mchacher/sowel/main/plugins/registry.json";
// GitHub Contents API — reflects `main` immediately, with none of the ~5 min
// Fastly CDN that raw.githubusercontent.com serves (and that a `?t=` query
// string does NOT bypass). Used only by the manual "Refresh" button so a
// registry merge is visible within seconds; the passive/background path stays
// on raw to avoid the API's 60/h unauthenticated rate limit (issue #353).
const REGISTRY_API_URL =
  "https://api.github.com/repos/mchacher/sowel/contents/plugins/registry.json";
const REGISTRY_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
/**
 * Spec 249: opening a page asks for a check, at most this often for the whole
 * instance. GitHub allows 60 unauthenticated calls an hour, and every personal
 * source costs one too.
 */
const AUTO_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const SHA256_HEX = /^[a-f0-9]{64}$/i;

interface PackageRow {
  id: string;
  version: string;
  enabled: number;
  installed_at: string;
  manifest: string;
  type: string;
  source: string;
  pinned_sha256: string | null;
}

/** Options passed to install() and installFromGitHub(). */
export interface InstallOptions {
  /** Explicit confirmation that a community plugin can be installed (spec 089 C1). */
  confirmed?: boolean;
  /**
   * TOFU hash for personal-source installs and updates (spec 136): the
   * SHA256 the user confirmed in the UI. The downloaded tarball must
   * match it. Required on the personal path when `confirmed` is true.
   */
  expectedSha256?: string;
}

/** The answer to a check of the registry. */
export interface RegistryCheck {
  count: number;
  /** `local`: GitHub did not answer, the list is the one already known. */
  source: "remote" | "local";
  /** When GitHub last answered a check, null when never since the start. */
  checkedAt: string | null;
  /** An automatic check left out: the last one is recent. */
  skipped: boolean;
}

/** Store entry shape returned by getStore() (registry + personal sources). */
export type StoreEntry = PluginManifest & {
  compatible: boolean;
  compatReason?: string;
  isOfficial: boolean;
  tier: PackageTier;
  /** Localized name/description from the registry (spec 137 passthrough). */
  i18n?: RegistryEntry["i18n"];
  /** Free-form registry tags — feed the UI search index (spec 137). */
  tags?: string[];
};

/**
 * What a package id may contain. Matches the ids the official registry
 * actually uses: lowercase letters, digits, dashes and underscores, starting
 * with an alphanumeric. Anything else cannot name a directory under the
 * packages root, which is the only thing an id is ever used for.
 */
const PACKAGE_ID_FORMAT = /^[a-z0-9][a-z0-9_-]*$/;

/**
 * Generic package distribution manager.
 * Handles download, install, update, uninstall, registry, and DB persistence.
 * No domain-specific logic (no createPlugin, no integrationRegistry).
 */
export class PackageManager {
  private db: Database.Database;
  private logger: Logger;
  private pluginsDir: string;
  private stmts: ReturnType<typeof this.prepareStatements>;
  private registryCache: RegistryEntry[] | null = null;
  private registryCacheTime = 0;
  /** When GitHub last answered a check (spec 249), and the check under way. */
  private lastCheckAt: number | null = null;
  private checking: Promise<boolean> | null = null;
  /** One background read at a time: every package asks for the registry. */
  private refreshing = false;
  private sowelVersionCache: string | null = null;
  /** Personal plugin sources (spec 136). */
  readonly sources: PersonalSourceManager;

  constructor(db: Database.Database, logger: Logger) {
    this.db = db;
    this.logger = logger.child({ module: "package-manager" });
    this.pluginsDir = resolve(process.cwd(), "plugins");
    this.stmts = this.prepareStatements();
    this.sources = new PersonalSourceManager(db, logger);
  }

  private prepareStatements() {
    return {
      getAll: this.db.prepare("SELECT * FROM plugins"),
      getAllByType: this.db.prepare<[string]>("SELECT * FROM plugins WHERE type = ?"),
      getById: this.db.prepare<[string]>("SELECT * FROM plugins WHERE id = ?"),
      insert: this.db.prepare(
        `INSERT INTO plugins (id, version, enabled, installed_at, manifest, type, source, pinned_sha256)
         VALUES (@id, @version, @enabled, @installedAt, @manifest, @type, @source, @pinnedSha256)`,
      ),
      updateEnabled: this.db.prepare("UPDATE plugins SET enabled = ? WHERE id = ?"),
      updateManifest: this.db.prepare("UPDATE plugins SET version = ?, manifest = ? WHERE id = ?"),
      updateManifestAndPin: this.db.prepare(
        "UPDATE plugins SET version = ?, manifest = ?, pinned_sha256 = ? WHERE id = ?",
      ),
      remove: this.db.prepare<[string]>("DELETE FROM plugins WHERE id = ?"),
    };
  }

  /** Get the current Sowel version from package.json (cached). */
  getCurrentVersion(): string {
    if (this.sowelVersionCache) return this.sowelVersionCache;
    try {
      const pkgPath = resolve(process.cwd(), "package.json");
      const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as { version: string };
      this.sowelVersionCache = pkg.version;
      return pkg.version;
    } catch {
      return "0.0.0";
    }
  }

  /** Check if a sowelVersion constraint is compatible with the current version. */
  isCompatible(sowelVersion?: string): boolean {
    if (!sowelVersion) return true; // No constraint = compatible
    return satisfiesMinVersion(this.getCurrentVersion(), sowelVersion);
  }

  /** Refuse a package version that asks for a newer Sowel than this one. */
  private assertCompatible({ id, sowelVersion }: { id: string; sowelVersion?: string }): void {
    if (!sowelVersion || this.isCompatible(sowelVersion)) return;
    throw new SowelTooOldError(id, sowelVersion, this.getCurrentVersion());
  }

  /** Ensure plugins directory exists */
  ensureDir(): void {
    if (!existsSync(this.pluginsDir)) {
      mkdirSync(this.pluginsDir, { recursive: true });
    }
    // Leftovers of an install that was killed mid-way (no package id starts with a dot).
    for (const e of readdirSync(this.pluginsDir)) {
      if (e === ".tmp" || e.startsWith(".tmp-")) {
        rmSync(resolve(this.pluginsDir, e), { recursive: true, force: true });
      }
    }
  }

  /**
   * A private scratch directory per install/update/probe, on the same
   * filesystem as the plugins (the final step is a rename). Operations can run
   * in parallel, so they must not share one `.tmp`.
   */
  private makeTmpDir(): string {
    mkdirSync(this.pluginsDir, { recursive: true });
    return mkdtempSync(resolve(this.pluginsDir, ".tmp-"));
  }

  /**
   * Resolve the absolute path to a package directory.
   *
   * The single place a package id becomes a path, and therefore the single
   * place it is checked. A package id reaches here from a manifest inside a
   * downloaded tarball and from route parameters, and the result is handed to
   * `rmSync({ recursive: true })`, `rename()` and `cpSync()`, so an id of
   * `../../etc` would not merely read the wrong file.
   *
   * Two checks rather than one, because they fail differently. The format is
   * what a package id actually is (the registry's own ids are lowercase,
   * digits, dashes and underscores), and it rejects a traversal before any
   * path is built. The containment check then proves the result, which is what
   * makes the guarantee independent of the regex being exactly right.
   */
  getPackageDir(packageId: string): string {
    if (!PACKAGE_ID_FORMAT.test(packageId)) {
      throw new Error(`Invalid package id "${packageId}"`);
    }
    const dir = resolve(this.pluginsDir, packageId);
    const root = resolve(this.pluginsDir);
    if (!dir.startsWith(root + sep)) {
      throw new Error(`Invalid package id "${packageId}"`);
    }
    return dir;
  }

  /** Get all installed packages (raw DB data, no runtime enrichment) */
  getInstalled(): InstalledPackage[] {
    const rows = this.stmts.getAll.all() as PackageRow[];
    return rows.map((row) => this.rowToPackage(row));
  }

  /** Get installed packages filtered by type */
  getInstalledByType(type: PackageType): InstalledPackage[] {
    const rows = this.stmts.getAllByType.all(type) as PackageRow[];
    return rows.map((row) => this.rowToPackage(row));
  }

  /** Check if a package is installed */
  isInstalled(packageId: string): boolean {
    return !!this.stmts.getById.get(packageId);
  }

  /** Get a single installed package by ID */
  getById(packageId: string): InstalledPackage | undefined {
    const row = this.stmts.getById.get(packageId) as PackageRow | undefined;
    return row ? this.rowToPackage(row) : undefined;
  }

  /**
   * Get available packages (not yet installed): registry entries plus
   * personal-source entries (spec 136). Each entry is enriched with
   * `compatible`, `isOfficial` (spec 089 C1) and `tier` so the UI can
   * render the trust badge.
   */
  getStore(): StoreEntry[] {
    const entries = this.getRegistryEntries();
    const rows = this.stmts.getAll.all() as PackageRow[];
    const installedIds = new Set(rows.map((r) => r.id));

    const registryEntries = entries
      .filter((e) => !installedIds.has(e.id))
      .map((e) => {
        const compatible = this.isCompatible(e.sowelVersion);
        const official = isOfficial(e);
        return {
          id: e.id,
          name: e.name,
          version: e.version ?? "",
          description: e.description,
          icon: e.icon,
          author: e.author,
          repo: e.repo,
          type: (e.type as PackageType) ?? "integration",
          sowelVersion: e.sowelVersion,
          compatible,
          isOfficial: official,
          tier: (official ? "official" : "community") as PackageTier,
          ...(isRecipeCategory(e.category) ? { category: e.category } : {}),
          ...(e.i18n ? { i18n: e.i18n } : {}),
          ...(e.tags?.length ? { tags: e.tags } : {}),
          ...(e.settings ? { settings: e.settings } : {}),
          ...(e.requires ? { requires: e.requires } : {}),
          ...this.connectionOf(e),
          ...(!compatible ? { compatReason: `Requires Sowel >= ${e.sowelVersion}` } : {}),
        };
      });

    return [...registryEntries, ...this.getPersonalStoreEntries(rows)];
  }

  /** Get available packages from registry filtered by type */
  getStoreByType(type: PackageType): PluginManifest[] {
    return this.getStore().filter((m) => (m.type ?? "integration") === type);
  }

  /**
   * Resolve the display category of an installed package (spec 137).
   * Recipes only: the manifest's own category wins (personal-source recipes
   * self-declare), else the registry entry joined by id, else "other".
   * Integrations return undefined — they are not categorized.
   */
  resolvePackageCategory(manifest: PluginManifest): RecipeCategory | "other" | undefined {
    if ((manifest.type ?? "integration") !== "recipe") return undefined;
    if (isRecipeCategory(manifest.category)) return manifest.category;
    const registryCategory = this.getRegistryEntries().find((e) => e.id === manifest.id)?.category;
    return isRecipeCategory(registryCategory) ? registryCategory : "other";
  }

  /**
   * How an installed integration is presented (spec 243): the registry entry
   * wins, so a text is corrected without a release, then its own manifest.
   */
  resolveConnection(manifest: PluginManifest): ConnectionInfo | undefined {
    const entry = this.getRegistryEntries().find((e) => e.id === manifest.id);
    return parseConnection(entry?.connection) ?? parseConnection(manifest.connection);
  }

  /** What is declared of one setting of an installed integration (spec 243). */
  settingInfo(integrationId: string, key: string): SettingInfo | undefined {
    const installed = this.getById(integrationId);
    const connection = installed
      ? this.resolveConnection(installed.manifest)
      : this.getStore().find((e) => e.id === integrationId)?.connection;
    return connection?.settings?.[key];
  }

  private connectionOf(entry: RegistryEntry): { connection?: ConnectionInfo } {
    const connection = parseConnection(entry.connection);
    return connection ? { connection } : {};
  }

  /**
   * Synthesize store entries for personal sources (spec 136). Only
   * sources with a published release and no installed package from that
   * repo are listed. Rich metadata (real name, icon, type) lives in the
   * tarball's manifest and is unknown pre-install; the type is guessed
   * from the repo naming convention (sowel-recipe-* / sowel-plugin-*).
   */
  private getPersonalStoreEntries(rows: PackageRow[]): StoreEntry[] {
    const installedRepos = new Set(
      rows
        .map((r) => {
          try {
            return (JSON.parse(r.manifest) as PluginManifest).repo;
          } catch {
            return undefined;
          }
        })
        .filter(Boolean),
    );

    const out: StoreEntry[] = [];
    for (const source of this.sources.list()) {
      if (installedRepos.has(source.repo)) continue;
      const release = this.sources.getCachedRelease(source.repo);
      if (!release) continue;
      const [owner, repoName = ""] = source.repo.split("/");
      out.push({
        // The real plugin id is inside the tarball; use the repo path as a
        // unique store id. Install is keyed by repo, so this is display-only.
        id: source.repo,
        name: repoName.replace(/^sowel-(plugin|recipe)-/, ""),
        version: release.version,
        description: source.repo,
        icon: "Package",
        author: owner,
        repo: source.repo,
        type: repoName.startsWith("sowel-recipe-") ? "recipe" : "integration",
        compatible: true,
        isOfficial: false,
        tier: "personal",
      });
    }
    return out;
  }

  // ============================================================
  // Personal sources (spec 136)
  // ============================================================

  /** List personal sources with cached latest release info. */
  listPersonalSources(): PluginSource[] {
    return this.sources.list();
  }

  /**
   * Add a personal source. Refuses repos already present in the central
   * registry — those install from the store with registry-pinned hashes.
   */
  async addPersonalSource(repo: string): Promise<PluginSource> {
    if (this.getRegistryEntries().some((e) => e.repo === repo)) {
      throw new Error(`Repository "${repo}" is already in the plugin registry`);
    }
    return this.sources.add(repo);
  }

  /** Remove a personal source. Installed packages are left untouched. */
  removePersonalSource(repo: string): void {
    this.sources.remove(repo);
  }

  /**
   * Install from GitHub — download pre-built tarball, verify SHA256 against
   * registry entry, enforce community-plugin confirmation, extract, register
   * in DB. Returns the manifest. Does NOT load the package (caller handles
   * that). See spec 089.
   */
  async installFromGitHub(repo: string, opts: InstallOptions = {}): Promise<PluginManifest> {
    this.logger.info({ repo }, "Installing package from GitHub");

    // Spec 089 C1: resolve registry entry up front. An install of a repo
    // absent from the registry is refused outright — unless the repo is a
    // personal source explicitly added by an admin (spec 136).
    const entry = this.getRegistryEntries().find((e) => e.repo === repo);
    if (!entry) {
      if (this.sources.has(repo)) {
        return this.installFromPersonalSource(repo, opts);
      }
      throw new Error(`Package not found in registry: ${repo}`);
    }
    if (!entry.sha256 || !SHA256_HEX.test(entry.sha256)) {
      throw new RegistryEntryInvalidError(entry.id, "sha256");
    }
    if (!isOfficial(entry) && !opts.confirmed) {
      const owner = entry.owner ?? entry.repo.split("/")[0] ?? "unknown";
      throw new CommunityPluginConfirmationRequiredError(entry.id, owner);
    }

    const tmpDir = this.makeTmpDir();
    try {
      const extractDir = await this.downloadPrebuiltAsset(
        repo,
        tmpDir,
        entry.sha256,
        entry.id,
        entry.version,
      );

      // Read and validate manifest
      const manifestPath = resolve(extractDir, "manifest.json");
      if (!existsSync(manifestPath)) {
        throw new Error("Package archive does not contain manifest.json");
      }

      const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as PluginManifest;
      this.validateManifest(manifest);
      this.assertCompatible(manifest);

      // Check if already installed
      const existing = this.stmts.getById.get(manifest.id) as PackageRow | undefined;
      if (existing) {
        throw new Error(`Package "${manifest.id}" is already installed`);
      }

      // Move to final directory
      const pkgDir = this.getPackageDir(manifest.id);
      if (existsSync(pkgDir)) {
        rmSync(pkgDir, { recursive: true });
      }
      await rename(extractDir, pkgDir);

      // Insert into DB
      const type = manifest.type ?? "integration";
      this.stmts.insert.run({
        id: manifest.id,
        version: manifest.version,
        enabled: 1,
        installedAt: new Date().toISOString(),
        manifest: JSON.stringify(manifest),
        type,
        source: "registry",
        pinnedSha256: null,
      });

      this.logger.info(
        { packageId: manifest.id, version: manifest.version, type },
        "Package installed",
      );
      return manifest;
    } finally {
      try {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  /**
   * Personal-source install (spec 136) — TOFU flow.
   *
   * Unconfirmed call: download the tarball, compute its SHA256, throw
   * PersonalPluginConfirmationRequiredError carrying {version, sha256}
   * for the UI modal. Nothing is extracted, nothing touches the DB.
   *
   * Confirmed call: re-download, require the tarball to match the
   * user-confirmed `expectedSha256` (closes the window between what was
   * shown and what is installed), run the personal-only manifest checks,
   * install, and pin the hash.
   */
  private async installFromPersonalSource(
    repo: string,
    opts: InstallOptions,
  ): Promise<PluginManifest> {
    const owner = repo.split("/")[0] ?? "unknown";
    const tmpDir = this.makeTmpDir();
    try {
      if (!opts.confirmed) {
        const probe = await this.downloadAndHash(repo, tmpDir);
        this.logger.info(
          { repo, version: probe.version, sha256: probe.sha256.slice(0, 12) },
          "Personal plugin install requires confirmation",
        );
        throw new PersonalPluginConfirmationRequiredError(repo, owner, probe.version, probe.sha256);
      }
      if (!opts.expectedSha256 || !SHA256_HEX.test(opts.expectedSha256)) {
        throw new Error(
          "Personal plugin install requires the expectedSha256 from the confirmation step",
        );
      }

      const expected = opts.expectedSha256.toLowerCase();
      const extractDir = await this.downloadPrebuiltAsset(repo, tmpDir, expected, repo);

      const manifestPath = resolve(extractDir, "manifest.json");
      if (!existsSync(manifestPath)) {
        throw new Error("Package archive does not contain manifest.json");
      }
      const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as PluginManifest;
      this.validateManifest(manifest);

      // Personal-only checks (registry entries are reviewed; these are not).
      if (manifest.repo !== repo) {
        throw new Error(
          `Package manifest declares repo "${manifest.repo}" but was installed from "${repo}"`,
        );
      }
      if (this.getRegistryEntries().some((e) => e.id === manifest.id)) {
        throw new Error(
          `Package id "${manifest.id}" shadows a plugin registry entry; rename the plugin id`,
        );
      }
      this.assertCompatible(manifest);
      const existing = this.stmts.getById.get(manifest.id) as PackageRow | undefined;
      if (existing) {
        throw new Error(`Package "${manifest.id}" is already installed`);
      }

      const pkgDir = this.getPackageDir(manifest.id);
      if (existsSync(pkgDir)) {
        rmSync(pkgDir, { recursive: true });
      }
      await rename(extractDir, pkgDir);

      const type = manifest.type ?? "integration";
      this.stmts.insert.run({
        id: manifest.id,
        version: manifest.version,
        enabled: 1,
        installedAt: new Date().toISOString(),
        manifest: JSON.stringify(manifest),
        type,
        source: "personal",
        pinnedSha256: expected,
      });

      this.sources.recordInstalled(repo, manifest.version);
      this.logger.info(
        { packageId: manifest.id, version: manifest.version, type, repo, tier: "personal" },
        "Personal package installed",
      );
      return manifest;
    } finally {
      try {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  /**
   * Download files for a package that exists in DB but is missing on disk.
   * Used after backup restore — downloads tarball without modifying DB.
   * SHA256 is still verified; user already accepted the plugin at first
   * install so no community-confirm prompt is re-issued here.
   */
  async downloadMissing(packageId: string): Promise<void> {
    const row = this.stmts.getById.get(packageId) as PackageRow | undefined;
    if (!row) {
      throw new Error(`Package "${packageId}" is not installed`);
    }
    // Spec 136: a personal package only ever trusts its own repository and hash.
    const installedRepo = this.rowToPackage(row).manifest.repo;
    const entry = row.source === "personal" ? undefined : this.findEntryById(packageId);
    const repo = entry?.repo ?? installedRepo;
    if (!repo) {
      throw new Error(
        `Package "${packageId}" has no repo in manifest or registry: cannot download`,
      );
    }
    let expectedSha256: string;
    let logId: string;
    if (entry) {
      if (!entry.sha256 || !SHA256_HEX.test(entry.sha256)) {
        throw new RegistryEntryInvalidError(entry.id, "sha256");
      }
      this.assertOwnerAccepted(entry, installedRepo);
      this.assertCompatible(entry);
      expectedSha256 = entry.sha256;
      logId = entry.id;
    } else {
      // Spec 136: personal package restored from backup — verify against
      // the TOFU-pinned hash instead of a registry hash. Works even if
      // the source itself was not (yet) re-added.
      if (row.source !== "personal") {
        throw new Error(`Package not found in registry: ${repo}`);
      }
      if (!row.pinned_sha256 || !SHA256_HEX.test(row.pinned_sha256)) {
        throw new Error(
          `Personal package "${row.id}" has no pinned SHA256; reinstall it explicitly`,
        );
      }
      expectedSha256 = row.pinned_sha256;
      logId = row.id;
    }

    const tmpDir = this.makeTmpDir();
    try {
      const extractDir = entry
        ? await this.downloadPrebuiltAsset(repo, tmpDir, expectedSha256, logId, entry.version)
        : await this.downloadPinnedAsset(repo, tmpDir, expectedSha256, logId, row.version);

      const manifestPath = resolve(extractDir, "manifest.json");
      if (!existsSync(manifestPath)) {
        throw new Error("Package archive does not contain manifest.json");
      }

      const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as PluginManifest;
      this.assertCompatible(manifest);

      const pkgDir = this.getPackageDir(manifest.id);
      if (existsSync(pkgDir)) {
        rmSync(pkgDir, { recursive: true });
      }
      await rename(extractDir, pkgDir);

      this.logger.info(
        { packageId: manifest.id, version: manifest.version },
        "Missing package downloaded",
      );
    } finally {
      try {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  /**
   * Update — download new version, replace files, update DB.
   * Caller must stop/unload before calling and reload after.
   * Personal packages (spec 136) follow the TOFU re-confirmation flow;
   * callers should run checkUpdate() BEFORE unloading so an
   * unconfirmed update never leaves the plugin stopped.
   */
  async updateFiles(packageId: string, opts: InstallOptions = {}): Promise<PluginManifest> {
    const row = this.stmts.getById.get(packageId) as PackageRow | undefined;
    if (!row) {
      throw new Error(`Package "${packageId}" is not installed`);
    }

    const currentManifest = JSON.parse(row.manifest) as PluginManifest;
    // Spec 089 C1: re-resolve registry entry for the SHA256 (may have changed
    // since last install if the registry advances).
    const entry = row.source === "personal" ? undefined : this.findEntryById(packageId);
    const repo = entry?.repo ?? currentManifest.repo ?? this.getRepoFromRegistry(packageId);
    if (!repo) {
      throw new Error(`Package "${packageId}" has no repo in manifest or registry: cannot update`);
    }

    this.logger.info({ packageId, from: row.version, repo }, "Updating package");

    if (row.source === "personal") {
      return this.updatePersonalFiles(row, repo, opts);
    }

    if (!entry) {
      throw new Error(`Package not found in registry: ${repo}`);
    }
    if (!entry.sha256 || !SHA256_HEX.test(entry.sha256)) {
      throw new RegistryEntryInvalidError(entry.id, "sha256");
    }
    this.assertOwnerAccepted(entry, currentManifest.repo);
    this.assertCompatible(entry);

    const tmpDir = this.makeTmpDir();
    try {
      const extractDir = await this.downloadPrebuiltAsset(
        repo,
        tmpDir,
        entry.sha256,
        entry.id,
        entry.version,
      );

      const manifestPath = resolve(extractDir, "manifest.json");
      if (!existsSync(manifestPath)) {
        throw new Error("New package version does not contain manifest.json");
      }
      const newManifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as PluginManifest;
      this.validateManifest(newManifest);
      // The catalogue may lag behind the manifest of the release.
      this.assertCompatible(newManifest);

      // Replace files
      const pkgDir = this.getPackageDir(packageId);
      if (existsSync(pkgDir)) {
        rmSync(pkgDir, { recursive: true });
      }
      await rename(extractDir, pkgDir);

      // Update DB
      this.stmts.updateManifest.run(newManifest.version, JSON.stringify(newManifest), packageId);

      this.logger.info(
        { packageId, from: row.version, to: newManifest.version },
        "Package updated",
      );
      return newManifest;
    } finally {
      try {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  /**
   * Personal-source update (spec 136). Unconfirmed: download + hash; if
   * the tarball differs from the pinned hash (any real update does),
   * throw PersonalPluginConfirmationRequiredError with the new identity.
   * Confirmed: verify against the user-approved expectedSha256, replace
   * files, re-pin.
   */
  private async updatePersonalFiles(
    row: PackageRow,
    repo: string,
    opts: InstallOptions,
  ): Promise<PluginManifest> {
    if (!this.sources.has(repo)) {
      throw new Error(
        `Personal source "${repo}" has been removed; re-add it to update this package`,
      );
    }
    const owner = repo.split("/")[0] ?? "unknown";
    const tmpDir = this.makeTmpDir();
    try {
      let expected: string;
      if (opts.confirmed) {
        if (!opts.expectedSha256 || !SHA256_HEX.test(opts.expectedSha256)) {
          throw new Error(
            "Personal plugin update requires the expectedSha256 from the confirmation step",
          );
        }
        expected = opts.expectedSha256.toLowerCase();
      } else {
        const probe = await this.downloadAndHash(repo, tmpDir);
        if (probe.sha256 !== (row.pinned_sha256 ?? "").toLowerCase()) {
          this.logger.info(
            { packageId: row.id, repo, version: probe.version, sha256: probe.sha256.slice(0, 12) },
            "Personal plugin update requires confirmation",
          );
          throw new PersonalPluginConfirmationRequiredError(
            repo,
            owner,
            probe.version,
            probe.sha256,
          );
        }
        // Content identical to what was already accepted — reinstalling the
        // same tarball needs no new consent.
        expected = probe.sha256;
      }

      const extractDir = await this.downloadPrebuiltAsset(repo, tmpDir, expected, row.id);

      const manifestPath = resolve(extractDir, "manifest.json");
      if (!existsSync(manifestPath)) {
        throw new Error("New package version does not contain manifest.json");
      }
      const newManifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as PluginManifest;
      this.validateManifest(newManifest);
      if (newManifest.repo !== repo) {
        throw new Error(
          `Package manifest declares repo "${newManifest.repo}" but was updated from "${repo}"`,
        );
      }
      this.assertCompatible(newManifest);

      const pkgDir = this.getPackageDir(row.id);
      if (existsSync(pkgDir)) {
        rmSync(pkgDir, { recursive: true });
      }
      await rename(extractDir, pkgDir);

      this.stmts.updateManifestAndPin.run(
        newManifest.version,
        JSON.stringify(newManifest),
        expected,
        row.id,
      );

      this.sources.recordInstalled(repo, newManifest.version);
      this.logger.info(
        { packageId: row.id, from: row.version, to: newManifest.version, tier: "personal" },
        "Personal package updated",
      );
      return newManifest;
    } finally {
      try {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  /**
   * Checks to run BEFORE stopping a plugin to update it, so that a refusal
   * leaves the running instance untouched. A registry package must not ask
   * for a newer Sowel (#1654). For an unconfirmed (spec 136)
   * personal update whose latest tarball differs from the pinned hash,
   * throws PersonalPluginConfirmationRequiredError while the user decides.
   */
  async checkUpdate(packageId: string, opts: InstallOptions = {}): Promise<void> {
    const row = this.stmts.getById.get(packageId) as PackageRow | undefined;
    if (!row) return;
    if (row.source !== "personal") {
      const entry = this.findEntryById(packageId);
      if (entry) this.assertCompatible(entry);
      return;
    }
    if (opts.confirmed) return;

    const manifest = JSON.parse(row.manifest) as PluginManifest;
    const repo = manifest.repo;
    if (!repo) {
      throw new Error(`Package "${packageId}" has no repo in manifest: cannot update`);
    }
    if (!this.sources.has(repo)) {
      throw new Error(
        `Personal source "${repo}" has been removed; re-add it to update this package`,
      );
    }

    const tmpDir = this.makeTmpDir();
    try {
      const probe = await this.downloadAndHash(repo, tmpDir);
      if (probe.sha256 !== (row.pinned_sha256 ?? "").toLowerCase()) {
        const owner = repo.split("/")[0] ?? "unknown";
        throw new PersonalPluginConfirmationRequiredError(repo, owner, probe.version, probe.sha256);
      }
    } finally {
      try {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  /** Remove package files and DB record. Caller must stop/unload first. */
  removeFiles(packageId: string): void {
    const row = this.stmts.getById.get(packageId) as PackageRow | undefined;
    if (!row) {
      throw new Error(`Package "${packageId}" is not installed`);
    }

    const pkgDir = this.getPackageDir(packageId);
    if (existsSync(pkgDir)) {
      rmSync(pkgDir, { recursive: true });
    }

    this.stmts.remove.run(packageId);
    this.logger.info({ packageId }, "Package removed");
  }

  /** Set enabled flag in DB */
  setEnabled(packageId: string, enabled: boolean): void {
    const row = this.stmts.getById.get(packageId) as PackageRow | undefined;
    if (!row) {
      throw new Error(`Package "${packageId}" is not installed`);
    }
    this.stmts.updateEnabled.run(enabled ? 1 : 0, packageId);
  }

  /** Read registry and return a map of packageId → latest version */
  getLatestVersions(): Map<string, string> {
    const versions = new Map<string, string>();
    for (const e of this.getRegistryEntries()) {
      if (e.version) versions.set(e.id, e.version);
    }
    return versions;
  }

  /**
   * Latest available version for an installed package, source-aware
   * (spec 136): registry packages read the registry, personal packages
   * read the source repo's cached latest release. Personal packages are
   * never version-checked against the registry (and vice versa).
   */
  getLatestVersionFor(pkg: InstalledPackage): string | undefined {
    if (pkg.source === "personal") {
      if (!pkg.manifest.repo) return undefined;
      return this.sources.getCachedRelease(pkg.manifest.repo)?.version;
    }
    return this.getLatestVersions().get(pkg.manifest.id);
  }

  /**
   * The version to offer as an update for an installed package, or
   * undefined when it is already up to date. Unlike
   * `getLatestVersionFor`, this compares semver instead of testing for
   * inequality: a cached "latest" that is older than what is installed
   * (a stale release cache, a rolled-back registry entry) is not an
   * update and must never be offered — otherwise the UI proposes a
   * downgrade to a version the user already skipped.
   */
  getAvailableUpdateFor(pkg: InstalledPackage): string | undefined {
    // An update this Sowel cannot run is offered once Sowel itself is updated (#1654).
    const entry = pkg.source === "personal" ? undefined : this.findEntryById(pkg.manifest.id);
    if (entry && !this.isCompatible(entry.sowelVersion)) return undefined;
    const latest = this.getLatestVersionFor(pkg);
    return latest && isNewerVersion(latest, pkg.manifest.version) ? latest : undefined;
  }

  /**
   * Registry entry of an installed registry package. Looked up by id, which is
   * also what the offered version is read from: the repository recorded at
   * install time goes stale when the plugin is handed over to another owner.
   */
  private findEntryById(packageId: string): RegistryEntry | undefined {
    return this.getRegistryEntries().find((e) => e.id === packageId);
  }

  /**
   * Spec 089 C1: the user accepted the owner a package was installed from. A
   * hand-over to an official owner needs no consent, one to any other owner
   * does, and only the install flow asks for it.
   */
  private assertOwnerAccepted(entry: RegistryEntry, installedRepo: string | undefined): void {
    if (!installedRepo || installedRepo === entry.repo) return;
    const owner = entry.owner ?? entry.repo.split("/")[0] ?? "unknown";
    if (!isOfficial(entry) && owner !== installedRepo.split("/")[0]) {
      throw new Error(
        `Package "${entry.id}" is now published by the community owner "${owner}": uninstall it and install it again to accept the new owner`,
      );
    }
    this.logger.info(
      { packageId: entry.id, from: installedRepo, to: entry.repo },
      "Package repository moved",
    );
  }

  /** Lookup repo URL from registry */
  getRepoFromRegistry(packageId: string): string | undefined {
    return this.findEntryById(packageId)?.repo;
  }

  /**
   * Warm the registry cache by fetching the remote registry.
   * Must be called once at startup before any getStore()/getLatestVersions() calls.
   * Falls back to local file if remote is unreachable.
   */
  async warmRegistryCache(): Promise<void> {
    await this.fetchRemoteRegistry(false);
    // Spec 136: warm the personal-source release cache too (best effort).
    try {
      await this.sources.refreshAll();
    } catch (err) {
      this.logger.warn({ err }, "Failed to warm personal source cache");
    }
  }

  /**
   * Force refresh the remote registry, bypassing the CDN cache, and the
   * personal-source release cache (spec 136). Behind the "Refresh" buttons, and
   * with `auto` behind the opening of a page: skipped then when GitHub answered
   * a moment ago (spec 249). Those who ask during a check share its answer.
   */
  async refreshRegistryNow({ auto = false } = {}): Promise<RegistryCheck> {
    const recent =
      this.lastCheckAt !== null && Date.now() - this.lastCheckAt < AUTO_CHECK_INTERVAL_MS;
    const skipped = auto && recent && !this.checking;
    let fetched = true;
    if (!skipped) {
      this.checking ??= this.checkRemote(auto).finally(() => {
        this.checking = null;
      });
      fetched = await this.checking;
    }
    return {
      count: this.registryCache?.length ?? 0,
      source: fetched ? "remote" : "local",
      checkedAt: this.lastCheckAt === null ? null : new Date(this.lastCheckAt).toISOString(),
      skipped,
    };
  }

  private async checkRemote(auto: boolean): Promise<boolean> {
    const fetched = await this.fetchRemoteRegistry(true);
    try {
      await this.sources.refreshAll(true, { spareFailed: auto });
    } catch (err) {
      this.logger.warn({ err }, "Failed to refresh personal source cache");
    }
    if (fetched) this.lastCheckAt = Date.now();
    return fetched;
  }

  /**
   * Internal: fetch registry.json from GitHub raw. When `force` is true, append
   * a cache-busting query string so we bypass the raw CDN's 5-min cache.
   */
  private async fetchRemoteRegistry(force: boolean): Promise<boolean> {
    // Force (manual Refresh) → Contents API, which is not behind raw's 5 min
    // CDN. Passive → raw (cached, no API rate-limit exposure). See issue #353.
    const url = force ? REGISTRY_API_URL : REGISTRY_URL;
    const headers: Record<string, string> = force
      ? { Accept: "application/vnd.github.raw" }
      : { Accept: "application/json" };
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
      if (res.ok) {
        const entries = (await res.json()) as RegistryEntry[];
        if (Array.isArray(entries) && entries.length > 0) {
          this.registryCache = entries;
          this.registryCacheTime = Date.now();
          this.logger.info({ count: entries.length, force }, "Remote registry loaded");
          return true;
        }
      }
      // On a forced refresh, if the API path fails (rate limit, outage), retry
      // once via raw before falling back to local — raw is usually only a few
      // minutes stale, still better than the on-disk snapshot.
      if (force) {
        const rawRes = await fetch(REGISTRY_URL, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(10_000),
        });
        if (rawRes.ok) {
          const entries = (await rawRes.json()) as RegistryEntry[];
          if (Array.isArray(entries) && entries.length > 0) {
            this.registryCache = entries;
            this.registryCacheTime = Date.now();
            this.logger.info(
              { count: entries.length, force, via: "raw-fallback" },
              "Remote registry loaded",
            );
            return true;
          }
        }
      }
    } catch {
      // Remote unreachable — fall back to local
    }
    // What was read before is newer than the file shipped with this version:
    // going back to that one would hide the updates already known (spec 249).
    if (!this.registryCache) this.readLocalRegistry();
    this.logger.info(
      { count: this.registryCache?.length ?? 0 },
      "Remote registry unreachable, using the one known",
    );
    return false;
  }

  /**
   * Get registry entries from cache.
   * If cache is stale (>1h), trigger a background refresh and return stale data.
   */
  private getRegistryEntries(): RegistryEntry[] {
    if (this.registryCache && Date.now() - this.registryCacheTime < REGISTRY_CACHE_TTL_MS) {
      return this.registryCache;
    }

    // Trigger background refresh for next call
    this.refreshRegistryInBackground();

    // Return stale cache or local fallback
    if (this.registryCache) return this.registryCache;
    return this.readLocalRegistry();
  }

  private readLocalRegistry(): RegistryEntry[] {
    const registryPath = resolve(this.pluginsDir, "registry.json");
    if (!existsSync(registryPath)) return [];
    try {
      const entries = JSON.parse(readFileSync(registryPath, "utf-8")) as RegistryEntry[];
      this.registryCache = entries;
      this.registryCacheTime = Date.now();
      return entries;
    } catch {
      return [];
    }
  }

  private refreshRegistryInBackground(): void {
    if (this.refreshing) return;
    this.refreshing = true;
    fetch(REGISTRY_URL, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const entries = (await res.json()) as RegistryEntry[];
        if (Array.isArray(entries) && entries.length > 0) {
          this.registryCache = entries;
          this.registryCacheTime = Date.now();
          this.logger.debug({ count: entries.length }, "Remote registry refreshed");
        }
      })
      .catch(() => {
        // Silently fall back to cache/local
      })
      .finally(() => {
        this.refreshing = false;
      });
  }

  // ============================================================
  // Internal helpers
  // ============================================================

  /**
   * What GitHub says of the release of `version`, or of the latest one when no
   * version is asked. Tags carry a leading "v" or not: the second lookup only
   * happens when the first one finds nothing.
   */
  private async fetchRelease(repo: string, version?: string): Promise<Response> {
    // Built through the checked constructors rather than interpolated here:
    // `repo` reaches the path of an authenticated outbound request, and a value
    // carrying a traversal or an `@` points it at another host. The install
    // route validates the shape too, but a schema is not a barrier anything
    // downstream can see, and this method is also reached from the store.
    const urls =
      version === undefined
        ? [PersonalSourceManager.latestReleaseUrl(repo)]
        : [`v${version}`, version]
            .filter((tag) => PersonalSourceManager.isValidTag(tag)) // no release can carry another
            .map((tag) => PersonalSourceManager.taggedReleaseUrl(repo, tag));
    for (const apiUrl of urls) {
      const releaseRes = await fetch(apiUrl, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (releaseRes.status !== 404) return releaseRes;
    }
    throw new ReleaseNotFoundError(
      version === undefined
        ? `No release of ${repo} was found on GitHub`
        : `Release ${version} of ${repo} was not found on GitHub`,
    );
  }

  /**
   * Download the sowel-*.tar.gz asset of a release of `repo` to
   * `<tmpDir>/package.tar.gz`: the release of `version`, or the latest one
   * without it. Returns the tarball path, its SHA256 and the release version
   * (tag with leading "v" stripped).
   */
  private async downloadTarball(
    repo: string,
    tmpDir: string,
    version?: string,
  ): Promise<{ tarballPath: string; sha256: string; version: string }> {
    const releaseRes = await this.fetchRelease(repo, version);

    if (!releaseRes.ok) {
      throw new Error(`GitHub API error: ${releaseRes.status} ${releaseRes.statusText}`);
    }

    const release = (await releaseRes.json()) as {
      tag_name: string;
      assets?: { name: string; browser_download_url: string }[];
    };

    const asset = release.assets?.find(
      (a) => a.name.startsWith("sowel-") && a.name.endsWith(".tar.gz"),
    );
    if (!asset) {
      throw new ReleaseNotFoundError(
        `Release ${release.tag_name} for ${repo} has no pre-built tarball asset (sowel-*.tar.gz)`,
      );
    }

    this.logger.debug(
      { repo, asset: asset.name, tag: release.tag_name },
      "Downloading pre-built package asset",
    );

    const tarballRes = await fetch(asset.browser_download_url);
    if (!tarballRes.ok || !tarballRes.body) {
      throw new Error(`Failed to download asset: ${tarballRes.status}`);
    }

    mkdirSync(tmpDir, { recursive: true });
    const tarballPath = resolve(tmpDir, "package.tar.gz");

    const fileStream = createWriteStream(tarballPath);
    await pipeline(tarballRes.body as unknown as NodeJS.ReadableStream, fileStream);

    const sha256 = createHash("sha256").update(readFileSync(tarballPath)).digest("hex");
    return { tarballPath, sha256, version: release.tag_name.replace(/^v/, "") };
  }

  /**
   * TOFU probe (spec 136): download the latest tarball, return its
   * identity, delete the file. Nothing is extracted.
   */
  private async downloadAndHash(
    repo: string,
    tmpDir: string,
  ): Promise<{ version: string; sha256: string }> {
    const { tarballPath, sha256, version } = await this.downloadTarball(repo, tmpDir);
    try {
      rmSync(tarballPath);
    } catch {
      /* ignore */
    }
    return { version, sha256 };
  }

  /**
   * The archive a personal package was pinned on (spec 136), from the release
   * of its installed version. Nothing makes the tags of a personal repository
   * follow its manifests: when that release is missing, empty or holds another
   * archive, the latest one is tried, under the same hash.
   */
  private async downloadPinnedAsset(
    repo: string,
    tmpDir: string,
    pinnedSha256: string,
    packageId: string,
    version: string,
  ): Promise<string> {
    const notThere = (e: unknown) =>
      e instanceof ReleaseNotFoundError || e instanceof ChecksumMismatchError;
    try {
      return await this.downloadPrebuiltAsset(repo, tmpDir, pinnedSha256, packageId, version);
    } catch (err) {
      if (!notThere(err)) throw err;
      this.logger.warn(
        { err, packageId, repo, version },
        "The release of the installed version is not the pinned one, trying the latest",
      );
      try {
        return await this.downloadPrebuiltAsset(repo, tmpDir, pinnedSha256, packageId);
      } catch (latestErr) {
        // Not there either: the first failure names the version that is missing.
        throw notThere(latestErr) ? err : latestErr;
      }
    }
  }

  private async downloadPrebuiltAsset(
    repo: string,
    tmpDir: string,
    expectedSha256: string,
    logId: string,
    version?: string,
  ): Promise<string> {
    const { tarballPath, sha256: actual } = await this.downloadTarball(repo, tmpDir, version);

    // ── SHA256 integrity check (spec 089 C1, spec 136 TOFU) ───
    const expected = expectedSha256.toLowerCase();
    if (actual !== expected) {
      try {
        rmSync(tarballPath);
      } catch {
        /* ignore */
      }
      this.logger.warn(
        { pluginId: logId, expected: expected.slice(0, 12), actual: actual.slice(0, 12) },
        "Plugin tarball SHA256 mismatch — refusing install",
      );
      throw new ChecksumMismatchError(logId, expected, actual);
    }
    this.logger.debug({ pluginId: logId, sha256: actual.slice(0, 12) }, "Tarball SHA256 verified");

    const extractDir = resolve(tmpDir, "extract");
    mkdirSync(extractDir, { recursive: true });

    // ── Tar extraction hardening (spec 089 C1) ────────────────
    // GNU tar strips leading slashes from absolute paths by default
    // ("Removing leading `/'" warning), so a tarball entry `/tmp/owned`
    // extracts to `<extract>/tmp/owned` — safe.
    // We add:
    //   --no-same-owner: don't preserve archive uid/gid (GNU only)
    //   --no-same-permissions: don't preserve archive mode bits (GNU only)
    // BSD tar (macOS dev) doesn't accept these flags. The defence-in-depth
    // symlink post-scan and path-prefix check still run on every platform.
    const tarFlags =
      process.platform === "linux" ? ["--no-same-owner", "--no-same-permissions"] : [];
    try {
      await execFile("tar", ["-xzf", tarballPath, "-C", extractDir, ...tarFlags]);
    } catch (err) {
      throw new Error(
        `Failed to extract tarball: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }

    // ── Symlink post-extraction scan (spec 089 C1) ────────────
    // Refuse only symlinks that escape the extract dir (the real attack
    // vector — e.g. link → /etc/passwd or ../../sensitive). Internal
    // symlinks that point within the extracted tree are legitimate and
    // common (e.g. node_modules/.bin/* shipped by every npm package).
    this.assertNoEscapingSymlinks(extractDir, extractDir, logId);

    return extractDir;
  }

  /**
   * Walk a directory recursively. Throw SymlinkInTarballError if any
   * symlink's target resolves OUTSIDE the extract root (escape attempt).
   * Symlinks pointing within the root are allowed — npm packages
   * routinely ship node_modules/.bin/* symlinks like that.
   */
  private assertNoEscapingSymlinks(root: string, dir: string, pluginId: string): void {
    const rootAbs = resolve(root);
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = resolve(dir, e.name);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) {
        const target = readlinkSync(full);
        // Resolve target relative to the symlink's parent dir (POSIX semantics).
        const resolved = resolve(dir, target);
        if (resolved !== rootAbs && !resolved.startsWith(rootAbs + sep)) {
          // Best-effort cleanup before bailing.
          try {
            rmSync(root, { recursive: true, force: true });
          } catch {
            /* ignore */
          }
          throw new SymlinkInTarballError(pluginId, relative(root, full));
        }
        // Internal symlink — safe, skip (don't recurse into it).
        continue;
      }
      if (e.isDirectory()) {
        this.assertNoEscapingSymlinks(root, full, pluginId);
      }
    }
  }

  private rowToPackage(row: PackageRow): InstalledPackage {
    let manifest: PluginManifest;
    try {
      manifest = JSON.parse(row.manifest) as PluginManifest;
    } catch {
      manifest = {
        id: row.id,
        name: row.id,
        version: row.version,
        description: "",
        icon: "Puzzle",
        repo: this.getRepoFromRegistry(row.id) ?? "",
      };
    }
    return {
      manifest,
      enabled: row.enabled === 1,
      installedAt: row.installed_at,
      type: (row.type as PackageType) ?? "integration",
      source: (row.source as PackageSource) ?? "registry",
    };
  }

  private validateManifest(manifest: PluginManifest): void {
    if (!manifest.id || typeof manifest.id !== "string") {
      throw new Error("Package manifest missing 'id'");
    }
    if (!manifest.name || typeof manifest.name !== "string") {
      throw new Error("Package manifest missing 'name'");
    }
    if (!manifest.version || typeof manifest.version !== "string") {
      throw new Error("Package manifest missing 'version'");
    }
    if (!manifest.description || typeof manifest.description !== "string") {
      throw new Error("Package manifest missing 'description'");
    }
    if (!manifest.icon || typeof manifest.icon !== "string") {
      throw new Error("Package manifest missing 'icon'");
    }
    if (!manifest.repo || typeof manifest.repo !== "string") {
      throw new Error("Package manifest missing 'repo' (GitHub owner/repo)");
    }
  }
}
