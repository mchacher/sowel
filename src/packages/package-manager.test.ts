// SECURITY: regression guards for spec 089 C1.
//
// These tests demonstrate that the plugin supply-chain attacks are blocked.
// Each test crafts a malicious situation (community plugin without consent,
// tampered tarball, missing checksum, symlink in archive) and asserts that
// install() refuses the operation.
//
// Per spec 089 methodology, these tests were written first to demonstrate
// the vulnerability on `main` (attack succeeds). After the fix, they assert
// the attack is blocked.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Database from "better-sqlite3";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  readdirSync,
} from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";
import type { PluginManifest } from "../shared/types.js";
import { PackageManager } from "./package-manager.js";
import { PersonalSourceManager } from "./personal-sources.js";
import { applyMigrations } from "../test-helpers/migrations.js";
import {
  ChecksumMismatchError,
  CommunityPluginConfirmationRequiredError,
  PersonalPluginConfirmationRequiredError,
  RegistryEntryInvalidError,
  ReleaseNotFoundError,
  SymlinkInTarballError,
  isOfficial,
  isRecipeCategory,
  type RegistryEntry,
} from "./registry-types.js";
import { createLogger } from "../core/logger.js";

const execFile = promisify(execFileCb);
const logger = createLogger("silent").logger;

function createTestDb(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  applyMigrations(db);
  return db;
}

// ─── Build a real .tar.gz from a directory (uses system tar). ─────────────
async function buildTarball(srcDir: string, dest: string): Promise<void> {
  await execFile("tar", ["-czf", dest, "-C", srcDir, "."]);
}

function sha256OfFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// ─── Helpers to install a tarball into a fake "GitHub release" mock. ──────
function mockGithubFetch(tarballPath: string): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | RequestInfo) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("https://api.github.com/repos/")) {
        return new Response(
          JSON.stringify({
            tag_name: "v1.0.0",
            assets: [
              {
                name: "sowel-plugin-test-1.0.0.tar.gz",
                browser_download_url: "https://example.invalid/sowel-test.tar.gz",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.startsWith("https://example.invalid/")) {
        return new Response(readFileSync(tarballPath), {
          status: 200,
          headers: { "content-type": "application/gzip" },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }),
  );
}

describe("PackageManager — spec 089 C1 attack regression guards", () => {
  let tmpDir: string;
  let pluginsDir: string;
  let db: Database.Database;
  let manager: PackageManager;
  let pkgSrcDir: string;
  let tarballPath: string;
  let realSha256: string;
  let originalCwd: string;

  beforeEach(async () => {
    originalCwd = process.cwd();
    tmpDir = mkdtempSync(resolve(tmpdir(), "sowel-pkg-test-"));
    pluginsDir = resolve(tmpDir, "plugins");
    mkdirSync(pluginsDir, { recursive: true });
    // PackageManager reads ./plugins relative to cwd
    process.chdir(tmpDir);

    db = createTestDb();
    manager = new PackageManager(db, logger);

    // Build a minimal valid plugin tarball: just a manifest.json inside.
    pkgSrcDir = resolve(tmpDir, "src-pkg");
    mkdirSync(pkgSrcDir, { recursive: true });
    writeFileSync(
      resolve(pkgSrcDir, "manifest.json"),
      JSON.stringify({
        id: "test-plugin",
        name: "Test Plugin",
        version: "1.0.0",
        description: "test",
        icon: "Puzzle",
        repo: "mchacher/sowel-plugin-test",
      }),
    );
    tarballPath = resolve(tmpDir, "test.tar.gz");
    await buildTarball(pkgSrcDir, tarballPath);
    realSha256 = sha256OfFile(tarballPath);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
    // Restore cwd BEFORE rmSync — otherwise the process is left with a
    // deleted directory as cwd, and any later process.cwd() call (e.g.
    // from the pino logger's worker thread) crashes with ENOENT/uv_cwd.
    try {
      process.chdir(originalCwd);
    } catch {
      /* best effort */
    }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Inject a registry entry into the in-memory cache. Bypasses fetch. */
  function setRegistry(entries: RegistryEntry[]): void {
    // The manager exposes no public setter — we reach into the cache fields
    // for test purposes only. Production code resets these on real fetch.
    (
      manager as unknown as { registryCache: RegistryEntry[]; registryCacheTime: number }
    ).registryCache = entries;
    (manager as unknown as { registryCacheTime: number }).registryCacheTime = Date.now();
  }

  // C1.5 — community plugin without confirmation
  it("refuses community plugin install without confirmed=true", async () => {
    setRegistry([
      {
        id: "test-plugin",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: "third-party",
        repo: "third-party/sowel-plugin-test",
        owner: "third-party",
        sha256: realSha256,
        tags: [],
      },
    ]);
    mockGithubFetch(tarballPath);

    await expect(manager.installFromGitHub("third-party/sowel-plugin-test")).rejects.toBeInstanceOf(
      CommunityPluginConfirmationRequiredError,
    );
  });

  // C1.6 — community plugin with confirmed=true proceeds (positive case)
  it("allows community plugin install when confirmed=true", async () => {
    setRegistry([
      {
        id: "test-plugin",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: "third-party",
        repo: "third-party/sowel-plugin-test",
        owner: "third-party",
        sha256: realSha256,
        tags: [],
      },
    ]);
    mockGithubFetch(tarballPath);

    const manifest = await manager.installFromGitHub("third-party/sowel-plugin-test", {
      confirmed: true,
    });
    expect(manifest.id).toBe("test-plugin");
  });

  // C1.2 — registry entry missing sha256 is refused
  it("refuses install when registry entry has no sha256", async () => {
    setRegistry([
      {
        id: "test-plugin",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: "mchacher",
        repo: "mchacher/sowel-plugin-test",
        owner: "mchacher",
        tags: [],
      },
    ]);
    mockGithubFetch(tarballPath);

    await expect(manager.installFromGitHub("mchacher/sowel-plugin-test")).rejects.toBeInstanceOf(
      RegistryEntryInvalidError,
    );
  });

  // C1.1 — tarball SHA256 does not match registry → ChecksumMismatchError
  it("refuses install when downloaded tarball SHA256 does not match registry", async () => {
    setRegistry([
      {
        id: "test-plugin",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: "mchacher",
        repo: "mchacher/sowel-plugin-test",
        owner: "mchacher",
        // Wrong hash — simulates a tampered tarball.
        sha256: "0".repeat(64),
        tags: [],
      },
    ]);
    mockGithubFetch(tarballPath);

    await expect(manager.installFromGitHub("mchacher/sowel-plugin-test")).rejects.toBeInstanceOf(
      ChecksumMismatchError,
    );
  });

  // C1.3 — tarball with a symlink that ESCAPES the extract dir is refused
  it("refuses install when tarball contains a symlink escaping the extract dir", async () => {
    // Absolute symlink → escapes any extract dir.
    const symlinkSrc = resolve(pkgSrcDir, "evil-link");
    symlinkSync("/etc/passwd", symlinkSrc);
    await buildTarball(pkgSrcDir, tarballPath);
    const newSha = sha256OfFile(tarballPath);

    setRegistry([
      {
        id: "test-plugin",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: "mchacher",
        repo: "mchacher/sowel-plugin-test",
        owner: "mchacher",
        sha256: newSha,
        tags: [],
      },
    ]);
    mockGithubFetch(tarballPath);

    await expect(manager.installFromGitHub("mchacher/sowel-plugin-test")).rejects.toBeInstanceOf(
      SymlinkInTarballError,
    );
  });

  // C1.3b — tarball with a symlink ESCAPING via .. traversal is refused
  it("refuses install when tarball contains a symlink escaping via .. traversal", async () => {
    const symlinkSrc = resolve(pkgSrcDir, "evil-link");
    // Build a relative symlink with many .. so it always escapes regardless
    // of where the tarball is extracted (e.g. /tmp/extract/evil-link → /etc/passwd).
    symlinkSync("../../../../../../../../etc/passwd", symlinkSrc);
    await buildTarball(pkgSrcDir, tarballPath);
    const newSha = sha256OfFile(tarballPath);

    setRegistry([
      {
        id: "test-plugin",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: "mchacher",
        repo: "mchacher/sowel-plugin-test",
        owner: "mchacher",
        sha256: newSha,
        tags: [],
      },
    ]);
    mockGithubFetch(tarballPath);

    await expect(manager.installFromGitHub("mchacher/sowel-plugin-test")).rejects.toBeInstanceOf(
      SymlinkInTarballError,
    );
  });

  // C1.3c — internal symlink (npm node_modules/.bin pattern) is ALLOWED
  it("allows install when tarball contains an internal symlink (e.g. node_modules/.bin)", async () => {
    // Mimic node_modules/.bin/foo → ../foo/bin.js (npm-installed package layout).
    const binDir = resolve(pkgSrcDir, "node_modules", ".bin");
    const targetDir = resolve(pkgSrcDir, "node_modules", "foo");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(resolve(targetDir, "bin.js"), "console.log('hi');\n");
    // Relative target pointing within the extract tree.
    symlinkSync("../foo/bin.js", resolve(binDir, "foo"));
    await buildTarball(pkgSrcDir, tarballPath);
    const newSha = sha256OfFile(tarballPath);

    setRegistry([
      {
        id: "test-plugin",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: "mchacher",
        repo: "mchacher/sowel-plugin-test",
        owner: "mchacher",
        sha256: newSha,
        tags: [],
      },
    ]);
    mockGithubFetch(tarballPath);

    const manifest = await manager.installFromGitHub("mchacher/sowel-plugin-test");
    expect(manifest.id).toBe("test-plugin");
  });

  // The registry id is what identifies an installed package: its repository
  // may be handed over to another owner.
  describe("repository moved to another owner", () => {
    const OLD_REPO = "third-party/sowel-plugin-test";
    const NEW_REPO = "mchacher/sowel-plugin-test";

    function entryFor(repo: string, sha256: string, overrides: Partial<RegistryEntry> = {}) {
      const owner = repo.split("/")[0] ?? "";
      return {
        id: "test-plugin",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: owner,
        repo,
        owner,
        sha256,
        tags: [],
        ...overrides,
      };
    }

    async function publish(
      version: string,
      repo: string,
      more: Partial<PluginManifest> = {},
    ): Promise<string> {
      writeFileSync(
        resolve(pkgSrcDir, "manifest.json"),
        JSON.stringify({
          id: "test-plugin",
          name: "Test Plugin",
          version,
          description: "test",
          icon: "Puzzle",
          repo,
          ...more,
        }),
      );
      await buildTarball(pkgSrcDir, tarballPath);
      mockGithubFetch(tarballPath);
      return sha256OfFile(tarballPath);
    }

    function releaseLookups(): string[] {
      return vi
        .mocked(fetch)
        .mock.calls.map(([input]) => String(input))
        .filter((url) => url.startsWith("https://api.github.com/repos/"));
    }

    beforeEach(async () => {
      const sha = await publish("1.0.0", OLD_REPO);
      setRegistry([entryFor(OLD_REPO, sha)]);
      await manager.installFromGitHub(OLD_REPO, { confirmed: true });
    });

    it("updates from the repository the registry now names", async () => {
      const sha = await publish("1.1.0", NEW_REPO);
      setRegistry([entryFor(NEW_REPO, sha)]);

      const manifest = await manager.updateFiles("test-plugin");

      expect(manifest.version).toBe("1.1.0");
      expect(manifest.repo).toBe(NEW_REPO);
      expect(releaseLookups()).not.toHaveLength(0);
      expect(releaseLookups().every((url) => url.includes(`/repos/${NEW_REPO}/`))).toBe(true);
    });

    it("still verifies the registry hash after the move", async () => {
      await publish("1.1.0", NEW_REPO);
      setRegistry([entryFor(NEW_REPO, "0".repeat(64))]);

      await expect(manager.updateFiles("test-plugin")).rejects.toBeInstanceOf(
        ChecksumMismatchError,
      );
    });

    it("downloads the missing files from the repository the registry now names", async () => {
      const sha = await publish("1.1.0", NEW_REPO);
      setRegistry([entryFor(NEW_REPO, sha)]);
      rmSync(resolve(pluginsDir, "test-plugin"), { recursive: true });

      await manager.downloadMissing("test-plugin");

      expect(existsSync(resolve(pluginsDir, "test-plugin", "manifest.json"))).toBe(true);
      expect(releaseLookups().every((url) => url.includes(`/repos/${NEW_REPO}/`))).toBe(true);
    });

    it("refuses to follow the package to another community owner", async () => {
      const sha = await publish("1.1.0", "stranger/sowel-plugin-test");
      setRegistry([entryFor("stranger/sowel-plugin-test", sha)]);

      await expect(manager.updateFiles("test-plugin")).rejects.toThrow(
        /community owner "stranger"/,
      );
      await expect(manager.downloadMissing("test-plugin")).rejects.toThrow(
        /community owner "stranger"/,
      );
      expect(fetch).not.toHaveBeenCalled();
    });

    it("follows a repository renamed by the same community owner", async () => {
      const sha = await publish("1.1.0", "third-party/renamed");
      setRegistry([entryFor("third-party/renamed", sha)]);

      await expect(manager.updateFiles("test-plugin")).resolves.toMatchObject({
        version: "1.1.0",
      });
    });

    describe("an update that asks for a newer Sowel (#1654)", () => {
      const installed = () => manager.getById("test-plugin")!;
      const onDisk = () =>
        JSON.parse(readFileSync(resolve(pluginsDir, "test-plugin", "manifest.json"), "utf-8"))
          .version as string;

      it("is not offered, and is refused before anything is downloaded", async () => {
        const sha = await publish("1.1.0", OLD_REPO);
        setRegistry([entryFor(OLD_REPO, sha, { version: "1.1.0", sowelVersion: ">=999.0.0" })]);

        expect(manager.getAvailableUpdateFor(installed())).toBeUndefined();
        const refused = /requires Sowel >= 999\.0\.0 .*update Sowel first/;
        await expect(manager.checkUpdate("test-plugin")).rejects.toThrow(refused);
        await expect(manager.updateFiles("test-plugin")).rejects.toThrow(refused);
        await expect(manager.downloadMissing("test-plugin")).rejects.toThrow(refused);
        expect(fetch).not.toHaveBeenCalled();
        expect(onDisk()).toBe("1.0.0");
      });

      it("is offered and installed once Sowel is recent enough", async () => {
        const sha = await publish("1.1.0", OLD_REPO);
        const sowelVersion = `>=${manager.getCurrentVersion()}`;
        setRegistry([entryFor(OLD_REPO, sha, { version: "1.1.0", sowelVersion })]);

        expect(manager.getAvailableUpdateFor(installed())).toBe("1.1.0");
        await expect(manager.checkUpdate("test-plugin")).resolves.toBeUndefined();
        await manager.updateFiles("test-plugin");
        expect(onDisk()).toBe("1.1.0");
      });

      it("is refused by its own manifest when the catalogue does not say it", async () => {
        const sha = await publish("1.1.0", OLD_REPO, { sowelVersion: ">=999.0.0" });
        setRegistry([entryFor(OLD_REPO, sha, { version: "1.1.0" })]);

        await expect(manager.updateFiles("test-plugin")).rejects.toThrow(/requires Sowel/);
        expect(onDisk()).toBe("1.0.0");
        expect(installed().manifest.version).toBe("1.0.0");
        rmSync(resolve(pluginsDir, "test-plugin"), { recursive: true });
        await expect(manager.downloadMissing("test-plugin")).rejects.toThrow(/requires Sowel/);
        await expect(manager.installFromGitHub(OLD_REPO, { confirmed: true })).rejects.toThrow(
          /requires Sowel/,
        );
        expect(existsSync(resolve(pluginsDir, "test-plugin"))).toBe(false);
      });
    });

    it("refuses an update and a re-download once the package left the registry", async () => {
      setRegistry([]);

      await expect(manager.updateFiles("test-plugin")).rejects.toThrow(/not found in registry/);
      await expect(manager.downloadMissing("test-plugin")).rejects.toThrow(/not found in registry/);
    });
  });

  // C1 — package absent from registry is refused (not silently downloaded)
  it("refuses install when repo is not in registry", async () => {
    setRegistry([]);
    mockGithubFetch(tarballPath);

    await expect(manager.installFromGitHub("attacker/foreign-repo")).rejects.toThrow(
      /not found in registry/,
    );
  });
});

// Pure helper — no fixtures.
describe("registry-types.isOfficial", () => {
  it("returns true for an owner in OFFICIAL_OWNERS", () => {
    expect(
      isOfficial({
        id: "x",
        name: "x",
        description: "x",
        icon: "x",
        author: "mchacher",
        repo: "mchacher/foo",
        owner: "mchacher",
        sha256: "a".repeat(64),
        tags: [],
      }),
    ).toBe(true);
  });

  it("returns false for an owner outside OFFICIAL_OWNERS", () => {
    expect(
      isOfficial({
        id: "x",
        name: "x",
        description: "x",
        icon: "x",
        author: "third-party",
        repo: "third-party/foo",
        owner: "third-party",
        sha256: "a".repeat(64),
        tags: [],
      }),
    ).toBe(false);
  });

  it("derives owner from repo when missing", () => {
    expect(
      isOfficial({
        id: "x",
        name: "x",
        description: "x",
        icon: "x",
        author: "mchacher",
        repo: "mchacher/foo",
        sha256: "a".repeat(64),
        tags: [],
      }),
    ).toBe(true);
  });
});

describe("PackageManager — forced registry refresh (issue #353)", () => {
  let tmpDir: string;
  let db: Database.Database;
  let manager: PackageManager;
  let originalCwd: string;

  const REGISTRY = [
    {
      id: "smart-cooling",
      type: "recipe",
      name: "Smart Cooling",
      description: "x",
      icon: "Snowflake",
      author: "mchacher",
      repo: "mchacher/sowel-recipe-smart-cooling",
      version: "1.2.0",
      owner: "mchacher",
      sha256: "d".repeat(64),
      tags: [],
    },
  ];

  beforeEach(() => {
    originalCwd = process.cwd();
    tmpDir = mkdtempSync(resolve(tmpdir(), "sowel-pkg-refresh-"));
    mkdirSync(resolve(tmpDir, "plugins"), { recursive: true });
    process.chdir(tmpDir);
    db = createTestDb();
    manager = new PackageManager(db, logger);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
    try {
      process.chdir(originalCwd);
    } catch {
      /* best effort */
    }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("forced refresh fetches the Contents API, not the raw CDN", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: URL | RequestInfo) => {
        const url = typeof input === "string" ? input : input.toString();
        urls.push(url);
        return new Response(JSON.stringify(REGISTRY), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const result = await manager.refreshRegistryNow();
    expect(result.source).toBe("remote");
    expect(result.count).toBe(1);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("api.github.com/repos/mchacher/sowel/contents/");
    expect(urls[0]).not.toContain("raw.githubusercontent.com");
  });

  it("falls back to raw when the Contents API fails on a forced refresh", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: URL | RequestInfo) => {
        const url = typeof input === "string" ? input : input.toString();
        urls.push(url);
        if (url.includes("api.github.com")) {
          return new Response("rate limited", { status: 403 });
        }
        return new Response(JSON.stringify(REGISTRY), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const result = await manager.refreshRegistryNow();
    expect(result.source).toBe("remote");
    expect(result.count).toBe(1);
    expect(urls.some((u) => u.includes("api.github.com"))).toBe(true);
    expect(urls.some((u) => u.includes("raw.githubusercontent.com"))).toBe(true);
  });

  describe("checks asked by the opening of a page (spec 249)", () => {
    const answering = () =>
      vi.fn(async () => new Response(JSON.stringify(REGISTRY), { status: 200 }));
    afterEach(() => vi.useRealTimers());

    it("asks GitHub once in ten minutes, and always on demand", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T10:00:00Z") });
      const fetch = answering();
      vi.stubGlobal("fetch", fetch);
      const first = await manager.refreshRegistryNow({ auto: true });
      expect(first).toMatchObject({ skipped: false, checkedAt: "2026-12-24T10:00:00.000Z" });

      vi.setSystemTime(new Date("2026-12-24T10:09:59Z"));
      const second = await manager.refreshRegistryNow({ auto: true });
      expect(second).toMatchObject({ skipped: true, source: "remote", checkedAt: first.checkedAt });
      expect(fetch).toHaveBeenCalledTimes(1);

      expect((await manager.refreshRegistryNow()).skipped).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(2);

      vi.setSystemTime(new Date("2026-12-24T10:20:00Z"));
      expect((await manager.refreshRegistryNow({ auto: true })).skipped).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    it("shares the check under way", async () => {
      const fetch = answering();
      vi.stubGlobal("fetch", fetch);
      await Promise.all([
        manager.refreshRegistryNow({ auto: true }),
        manager.refreshRegistryNow({ auto: true }),
        manager.refreshRegistryNow(),
      ]);
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("keeps the versions known when GitHub stops answering, and tries again", async () => {
      // Shipped with this version of Sowel, so older than what was read since.
      writeFileSync(
        resolve(tmpDir, "plugins", "registry.json"),
        JSON.stringify([{ ...REGISTRY[0], version: "1.0.0" }]),
      );
      vi.stubGlobal("fetch", answering());
      const { checkedAt } = await manager.refreshRegistryNow();
      const down = vi.fn(async () => {
        throw new Error("offline");
      });
      vi.stubGlobal("fetch", down);
      const failed = await manager.refreshRegistryNow();
      expect(failed).toMatchObject({ source: "local", checkedAt, skipped: false });
      expect(manager.getStore().map((e) => e.version)).toEqual(["1.2.0"]);
    });

    it("reads an expired registry once for all the packages", async () => {
      vi.stubGlobal("fetch", answering());
      await manager.refreshRegistryNow();
      (manager as unknown as { registryCacheTime: number }).registryCacheTime = 0;
      const pending = vi.fn(() => new Promise<Response>(() => {}));
      vi.stubGlobal("fetch", pending);
      for (let i = 0; i < 5; i++) manager.getStore();
      expect(pending).toHaveBeenCalledTimes(1);
    });

    it("does not count a failure as a check", async () => {
      const down = vi.fn(async () => {
        throw new Error("offline");
      });
      vi.stubGlobal("fetch", down);
      expect(await manager.refreshRegistryNow({ auto: true })).toMatchObject({
        source: "local",
        checkedAt: null,
      });
      expect((await manager.refreshRegistryNow({ auto: true })).skipped).toBe(false);
      expect(down).toHaveBeenCalledTimes(2);
    });
  });
});

// ─── Spec 136 — Personal plugin sources (TOFU trust model) ────────────────

describe("PackageManager — spec 136 personal plugin sources", () => {
  const PERSONAL_REPO = "jdupont/sowel-plugin-mytest";

  let tmpDir: string;
  let pluginsDir: string;
  let db: Database.Database;
  let manager: PackageManager;
  let pkgSrcDir: string;
  let tarballPath: string;
  let realSha256: string;
  let originalCwd: string;

  beforeEach(async () => {
    originalCwd = process.cwd();
    tmpDir = mkdtempSync(resolve(tmpdir(), "sowel-pkg-personal-"));
    pluginsDir = resolve(tmpDir, "plugins");
    mkdirSync(pluginsDir, { recursive: true });
    process.chdir(tmpDir);

    db = createTestDb();
    manager = new PackageManager(db, logger);
    setRegistry([]);

    pkgSrcDir = resolve(tmpDir, "src-pkg");
    mkdirSync(pkgSrcDir, { recursive: true });
    writePersonalManifest({});
    tarballPath = resolve(tmpDir, "personal.tar.gz");
    await buildTarball(pkgSrcDir, tarballPath);
    realSha256 = sha256OfFile(tarballPath);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
    try {
      process.chdir(originalCwd);
    } catch {
      /* best effort */
    }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function setRegistry(entries: RegistryEntry[]): void {
    (
      manager as unknown as { registryCache: RegistryEntry[]; registryCacheTime: number }
    ).registryCache = entries;
    (manager as unknown as { registryCacheTime: number }).registryCacheTime = Date.now();
  }

  function writePersonalManifest(overrides: Record<string, unknown>): void {
    writeFileSync(
      resolve(pkgSrcDir, "manifest.json"),
      JSON.stringify({
        id: "mytest",
        name: "My Test Plugin",
        version: "1.0.0",
        description: "personal test plugin",
        icon: "Puzzle",
        repo: PERSONAL_REPO,
        ...overrides,
      }),
    );
  }

  /** Mock GitHub API + asset download for the personal repo. */
  function mockPersonalFetch(assetPath: string, tag = "v1.0.0"): void {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: URL | RequestInfo) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("https://api.github.com/repos/")) {
          return new Response(
            JSON.stringify({
              tag_name: tag,
              assets: [
                {
                  name: `sowel-plugin-mytest-${tag.replace(/^v/, "")}.tar.gz`,
                  browser_download_url: "https://example.invalid/personal.tar.gz",
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url.startsWith("https://example.invalid/")) {
          return new Response(readFileSync(assetPath), {
            status: 200,
            headers: { "content-type": "application/gzip" },
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );
  }

  function getRow(
    id: string,
  ): { source: string; pinned_sha256: string | null; version: string } | undefined {
    return db.prepare("SELECT source, pinned_sha256, version FROM plugins WHERE id = ?").get(id) as
      { source: string; pinned_sha256: string | null; version: string } | undefined;
  }

  async function addSourceAndInstall(): Promise<void> {
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);
    await manager.installFromGitHub(PERSONAL_REPO, {
      confirmed: true,
      expectedSha256: realSha256,
    });
  }

  // ── Source management ─────────────────────────────────────────

  it("refuses adding a source with an invalid repo format", async () => {
    mockPersonalFetch(tarballPath);
    await expect(manager.addPersonalSource("not-a-repo")).rejects.toThrow(/Invalid repository/);
    await expect(manager.addPersonalSource("owner/repo/extra")).rejects.toThrow(
      /Invalid repository/,
    );
    expect(manager.listPersonalSources()).toHaveLength(0);
  });

  it("refuses adding a duplicate source", async () => {
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);
    await expect(manager.addPersonalSource(PERSONAL_REPO)).rejects.toThrow(/already added/);
    expect(manager.listPersonalSources()).toHaveLength(1);
  });

  it("refuses adding a repo that is already in the plugin registry", async () => {
    setRegistry([
      {
        id: "mytest",
        name: "x",
        description: "x",
        icon: "x",
        author: "jdupont",
        repo: PERSONAL_REPO,
        owner: "jdupont",
        sha256: "a".repeat(64),
        tags: [],
      },
    ]);
    mockPersonalFetch(tarballPath);
    await expect(manager.addPersonalSource(PERSONAL_REPO)).rejects.toThrow(
      /already in the plugin registry/,
    );
  });

  it("removes a source and refuses removing an unknown one", async () => {
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);
    manager.removePersonalSource(PERSONAL_REPO);
    expect(manager.listPersonalSources()).toHaveLength(0);
    expect(() => manager.removePersonalSource(PERSONAL_REPO)).toThrow(/not in the list/);
  });

  // ── TOFU install ──────────────────────────────────────────────

  it("unconfirmed personal install throws with version + sha256 and writes nothing", async () => {
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);

    let thrown: unknown;
    try {
      await manager.installFromGitHub(PERSONAL_REPO);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(PersonalPluginConfirmationRequiredError);
    const e = thrown as PersonalPluginConfirmationRequiredError;
    expect(e.repo).toBe(PERSONAL_REPO);
    expect(e.owner).toBe("jdupont");
    expect(e.version).toBe("1.0.0");
    expect(e.sha256).toBe(realSha256);

    expect(getRow("mytest")).toBeUndefined();
    expect(existsSync(resolve(pluginsDir, "mytest"))).toBe(false);
    expect(readdirSync(pluginsDir).filter((e) => e.startsWith(".tmp"))).toEqual([]);
  });

  it("gives each operation its own scratch dir and sweeps crash leftovers at boot", () => {
    const make = () => (manager as unknown as { makeTmpDir(): string }).makeTmpDir();
    const a = make();
    const b = make();
    expect(a).not.toBe(b);
    expect(a).toMatch(/\.tmp-[^/]+$/);
    mkdirSync(resolve(pluginsDir, ".tmp"), { recursive: true });

    manager.ensureDir();

    expect(readdirSync(pluginsDir).filter((e) => e.startsWith(".tmp"))).toEqual([]);
  });

  it("confirmed personal install without expectedSha256 is refused", async () => {
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);
    await expect(manager.installFromGitHub(PERSONAL_REPO, { confirmed: true })).rejects.toThrow(
      /expectedSha256/,
    );
    expect(getRow("mytest")).toBeUndefined();
  });

  it("confirmed personal install with a drifted tarball hash is refused", async () => {
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);
    await expect(
      manager.installFromGitHub(PERSONAL_REPO, { confirmed: true, expectedSha256: "0".repeat(64) }),
    ).rejects.toBeInstanceOf(ChecksumMismatchError);
    expect(getRow("mytest")).toBeUndefined();
    expect(existsSync(resolve(pluginsDir, "mytest"))).toBe(false);
  });

  it("confirmed personal install pins the hash and marks source=personal", async () => {
    await addSourceAndInstall();

    const row = getRow("mytest");
    expect(row).toBeDefined();
    expect(row!.source).toBe("personal");
    expect(row!.pinned_sha256).toBe(realSha256);
    expect(row!.version).toBe("1.0.0");
    expect(existsSync(resolve(pluginsDir, "mytest", "manifest.json"))).toBe(true);
  });

  it("refuses a personal package whose id shadows a registry entry", async () => {
    setRegistry([
      {
        id: "mytest",
        name: "Official mytest",
        description: "x",
        icon: "x",
        author: "mchacher",
        repo: "mchacher/sowel-plugin-mytest",
        owner: "mchacher",
        sha256: "a".repeat(64),
        tags: [],
      },
    ]);
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);
    await expect(
      manager.installFromGitHub(PERSONAL_REPO, { confirmed: true, expectedSha256: realSha256 }),
    ).rejects.toThrow(/shadows a plugin registry entry/);
    expect(getRow("mytest")).toBeUndefined();
  });

  it("refuses a personal package whose manifest declares a different repo", async () => {
    writePersonalManifest({ repo: "mchacher/sowel-plugin-zigbee2mqtt" });
    await buildTarball(pkgSrcDir, tarballPath);
    const sha = sha256OfFile(tarballPath);
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);
    await expect(
      manager.installFromGitHub(PERSONAL_REPO, { confirmed: true, expectedSha256: sha }),
    ).rejects.toThrow(/declares repo/);
    expect(getRow("mytest")).toBeUndefined();
  });

  it("refuses a personal package with an incompatible sowelVersion", async () => {
    // Test cwd has no package.json → current version resolves to 0.0.0.
    writePersonalManifest({ sowelVersion: ">=99.0.0" });
    await buildTarball(pkgSrcDir, tarballPath);
    const sha = sha256OfFile(tarballPath);
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);
    await expect(
      manager.installFromGitHub(PERSONAL_REPO, { confirmed: true, expectedSha256: sha }),
    ).rejects.toThrow(/requires Sowel/);
    expect(getRow("mytest")).toBeUndefined();
  });

  it("refuses a personal tarball containing an escaping symlink", async () => {
    symlinkSync("/etc/passwd", resolve(pkgSrcDir, "evil-link"));
    await buildTarball(pkgSrcDir, tarballPath);
    const sha = sha256OfFile(tarballPath);
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);
    await expect(
      manager.installFromGitHub(PERSONAL_REPO, { confirmed: true, expectedSha256: sha }),
    ).rejects.toBeInstanceOf(SymlinkInTarballError);
  });

  it("still refuses a repo that is neither in registry nor in sources (spec 089 regression)", async () => {
    mockPersonalFetch(tarballPath);
    await expect(manager.installFromGitHub("attacker/foreign-repo")).rejects.toThrow(
      /not found in registry/,
    );
  });

  it("registry install keeps source=registry and no pinned hash (regression)", async () => {
    setRegistry([
      {
        id: "mytest",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: "mchacher",
        repo: PERSONAL_REPO,
        owner: "mchacher",
        sha256: realSha256,
        tags: [],
      },
    ]);
    mockPersonalFetch(tarballPath);
    await manager.installFromGitHub(PERSONAL_REPO);
    const row = getRow("mytest");
    expect(row!.source).toBe("registry");
    expect(row!.pinned_sha256).toBeNull();
  });

  // ── TOFU update ───────────────────────────────────────────────

  async function publishV2(): Promise<{ tarball: string; sha: string }> {
    writePersonalManifest({ version: "2.0.0" });
    const v2Tarball = resolve(tmpDir, "personal-v2.tar.gz");
    await buildTarball(pkgSrcDir, v2Tarball);
    mockPersonalFetch(v2Tarball, "v2.0.0");
    return { tarball: v2Tarball, sha: sha256OfFile(v2Tarball) };
  }

  it("unconfirmed personal update with new content throws with the new hash, files untouched", async () => {
    await addSourceAndInstall();
    const v2 = await publishV2();

    let thrown: unknown;
    try {
      await manager.updateFiles("mytest");
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(PersonalPluginConfirmationRequiredError);
    const e = thrown as PersonalPluginConfirmationRequiredError;
    expect(e.version).toBe("2.0.0");
    expect(e.sha256).toBe(v2.sha);

    const row = getRow("mytest");
    expect(row!.version).toBe("1.0.0");
    expect(row!.pinned_sha256).toBe(realSha256);
  });

  it("confirmed personal update replaces files and re-pins the hash", async () => {
    await addSourceAndInstall();
    const v2 = await publishV2();

    const manifest = await manager.updateFiles("mytest", {
      confirmed: true,
      expectedSha256: v2.sha,
    });
    expect(manifest.version).toBe("2.0.0");

    const row = getRow("mytest");
    expect(row!.version).toBe("2.0.0");
    expect(row!.pinned_sha256).toBe(v2.sha);
  });

  it("unconfirmed personal update with unchanged content proceeds without confirmation", async () => {
    await addSourceAndInstall();
    // Same tarball still served — content identical to the pinned hash.
    const manifest = await manager.updateFiles("mytest");
    expect(manifest.version).toBe("1.0.0");
    expect(getRow("mytest")!.pinned_sha256).toBe(realSha256);
  });

  it("refuses a personal update after the source has been removed", async () => {
    await addSourceAndInstall();
    manager.removePersonalSource(PERSONAL_REPO);
    await expect(manager.updateFiles("mytest")).rejects.toThrow(/has been removed/);
    await expect(manager.checkUpdate("mytest")).rejects.toThrow(/has been removed/);
  });

  it("checkUpdate is a no-op for registry packages and confirmed calls", async () => {
    await addSourceAndInstall();
    await publishV2();
    // Confirmed → no probe, no throw.
    await expect(manager.checkUpdate("mytest", { confirmed: true })).resolves.toBeUndefined();
    // Unconfirmed with new content → throws.
    await expect(manager.checkUpdate("mytest")).rejects.toBeInstanceOf(
      PersonalPluginConfirmationRequiredError,
    );
    // Unknown package → no-op.
    await expect(manager.checkUpdate("nope")).resolves.toBeUndefined();
  });

  // ── Backup restore path ───────────────────────────────────────

  it("downloadMissing restores a personal package against the pinned hash", async () => {
    await addSourceAndInstall();
    rmSync(resolve(pluginsDir, "mytest"), { recursive: true });

    await manager.downloadMissing("mytest");
    expect(existsSync(resolve(pluginsDir, "mytest", "manifest.json"))).toBe(true);
  });

  it("downloadMissing refuses a personal package when the tarball drifted from the pinned hash", async () => {
    await addSourceAndInstall();
    rmSync(resolve(pluginsDir, "mytest"), { recursive: true });

    // Republished tarball under the same tag — content no longer matches.
    writePersonalManifest({ description: "tampered" });
    const tampered = resolve(tmpDir, "tampered.tar.gz");
    await buildTarball(pkgSrcDir, tampered);
    mockPersonalFetch(tampered);

    await expect(manager.downloadMissing("mytest")).rejects.toBeInstanceOf(ChecksumMismatchError);
    expect(existsSync(resolve(pluginsDir, "mytest"))).toBe(false);
  });

  it("downloadMissing refuses a package that is not installed (spec 089 regression)", async () => {
    mockPersonalFetch(tarballPath);
    await expect(manager.downloadMissing("attacker/foreign-repo")).rejects.toThrow(
      /is not installed/,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["the same id", "someone/other-repo"],
    ["the same id and repository", PERSONAL_REPO],
  ])("a personal package ignores a registry entry with %s", async (_label, repo) => {
    await addSourceAndInstall();
    rmSync(resolve(pluginsDir, "mytest"), { recursive: true });
    setRegistry([
      {
        id: "mytest",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: "someone",
        repo,
        owner: "someone",
        sha256: "0".repeat(64),
        tags: [],
      },
    ]);

    await manager.downloadMissing("mytest");

    expect(existsSync(resolve(pluginsDir, "mytest", "manifest.json"))).toBe(true);
  });

  // ── Store merge ───────────────────────────────────────────────

  it("getStore merges personal entries with tier=personal and excludes installed repos", async () => {
    setRegistry([
      {
        id: "official-one",
        name: "Official",
        description: "x",
        icon: "x",
        author: "mchacher",
        repo: "mchacher/sowel-plugin-official-one",
        owner: "mchacher",
        sha256: "a".repeat(64),
        tags: [],
      },
      {
        id: "community-one",
        name: "Community",
        description: "x",
        icon: "x",
        author: "third",
        repo: "third/sowel-plugin-community-one",
        owner: "third",
        sha256: "b".repeat(64),
        tags: [],
      },
    ]);
    mockPersonalFetch(tarballPath);
    await manager.addPersonalSource(PERSONAL_REPO);
    // Warm the release cache so the sync store synthesis sees the release.
    await manager.sources.fetchLatestRelease(PERSONAL_REPO);

    const store = manager.getStore();
    const tiers = new Map(store.map((e) => [e.id, e.tier]));
    expect(tiers.get("official-one")).toBe("official");
    expect(tiers.get("community-one")).toBe("community");
    expect(tiers.get(PERSONAL_REPO)).toBe("personal");

    const personal = store.find((e) => e.id === PERSONAL_REPO)!;
    expect(personal.name).toBe("mytest");
    expect(personal.version).toBe("1.0.0");
    expect(personal.author).toBe("jdupont");
    expect(personal.type).toBe("integration");

    // Install it — the personal store entry must disappear.
    await manager.installFromGitHub(PERSONAL_REPO, {
      confirmed: true,
      expectedSha256: realSha256,
    });
    expect(manager.getStore().find((e) => e.id === PERSONAL_REPO)).toBeUndefined();
  });

  it("getLatestVersionFor reads the source release for personal packages, registry for others", async () => {
    await addSourceAndInstall();
    await publishV2();
    await manager.sources.fetchLatestRelease(PERSONAL_REPO);

    const pkg = manager.getById("mytest")!;
    expect(pkg.source).toBe("personal");
    expect(manager.getLatestVersionFor(pkg)).toBe("2.0.0");
  });

  // ── Update badge (stale release cache regression) ─────────────

  it("stops offering a skipped release once a newer one has been installed", async () => {
    await addSourceAndInstall();

    // v1.1.0 ships and lands in the release cache — the user ignores the badge.
    writePersonalManifest({ version: "1.1.0" });
    const v11Tarball = resolve(tmpDir, "personal-v1.1.0.tar.gz");
    await buildTarball(pkgSrcDir, v11Tarball);
    mockPersonalFetch(v11Tarball, "v1.1.0");
    await manager.sources.fetchLatestRelease(PERSONAL_REPO);
    expect(manager.getAvailableUpdateFor(manager.getById("mytest")!)).toBe("1.1.0");

    // v2.0.0 ships before the 1h cache TTL expires. The update path reads
    // releases/latest live, so it installs 2.0.0 while the cache still
    // holds 1.1.0 — which used to be re-offered as an update forever.
    const v2 = await publishV2();
    await manager.updateFiles("mytest", { confirmed: true, expectedSha256: v2.sha });

    expect(getRow("mytest")!.version).toBe("2.0.0");
    expect(manager.getAvailableUpdateFor(manager.getById("mytest")!)).toBeUndefined();
  });

  it("never offers a cached release older than the installed version", async () => {
    await addSourceAndInstall();

    // Cache pinned to an older release with a fresh timestamp (no background
    // refresh): the raw lookup still reports it, the update check must not.
    const cache = (
      manager.sources as unknown as {
        releaseCache: Map<string, { release: { version: string }; status: string; time: number }>;
      }
    ).releaseCache;
    cache.set(PERSONAL_REPO, {
      release: { version: "0.9.0" },
      status: "available",
      time: Date.now(),
    });

    const pkg = manager.getById("mytest")!;
    expect(manager.getLatestVersionFor(pkg)).toBe("0.9.0");
    expect(manager.getAvailableUpdateFor(pkg)).toBeUndefined();
  });
});

// ─── Spec 137 — Recipe categories + store passthrough ─────────────────────

describe("PackageManager — spec 137 recipe categories", () => {
  let tmpDir: string;
  let db: Database.Database;
  let manager: PackageManager;
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    tmpDir = mkdtempSync(resolve(tmpdir(), "sowel-pkg-cat-"));
    mkdirSync(resolve(tmpDir, "plugins"), { recursive: true });
    process.chdir(tmpDir);
    db = createTestDb();
    manager = new PackageManager(db, logger);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
    try {
      process.chdir(originalCwd);
    } catch {
      /* best effort */
    }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function setRegistry(entries: RegistryEntry[]): void {
    (
      manager as unknown as { registryCache: RegistryEntry[]; registryCacheTime: number }
    ).registryCache = entries;
    (manager as unknown as { registryCacheTime: number }).registryCacheTime = Date.now();
  }

  function recipeEntry(overrides: Partial<RegistryEntry>): RegistryEntry {
    return {
      id: "motion-light",
      type: "recipe",
      name: "Motion Light",
      description: "Turn a light on when motion is detected",
      icon: "Lightbulb",
      author: "mchacher",
      repo: "mchacher/sowel-recipe-motion-light",
      owner: "mchacher",
      sha256: "a".repeat(64),
      tags: ["motion", "light"],
      ...overrides,
    };
  }

  // ── getStore passthrough ──────────────────────────────────────

  it("getStore passes a valid registry category through", () => {
    setRegistry([recipeEntry({ category: "lighting" })]);
    const entry = manager.getStore().find((e) => e.id === "motion-light")!;
    expect(entry.category).toBe("lighting");
  });

  it("getStore drops an invalid registry category value", () => {
    setRegistry([recipeEntry({ category: "disco" })]);
    const entry = manager.getStore().find((e) => e.id === "motion-light")!;
    expect(entry.category).toBeUndefined();
  });

  it("getStore passes i18n and tags through", () => {
    const i18n = { fr: { name: "Lumière mouvement", description: "Allume au mouvement" } };
    setRegistry([recipeEntry({ category: "lighting", i18n })]);
    const entry = manager.getStore().find((e) => e.id === "motion-light")!;
    expect(entry.i18n).toEqual(i18n);
    expect(entry.tags).toEqual(["motion", "light"]);
  });

  it("getStore keeps the pre-137 fields intact", () => {
    setRegistry([recipeEntry({ category: "lighting", version: "1.2.0" })]);
    const entry = manager.getStore().find((e) => e.id === "motion-light")!;
    expect(entry).toMatchObject({
      id: "motion-light",
      name: "Motion Light",
      version: "1.2.0",
      icon: "Lightbulb",
      author: "mchacher",
      repo: "mchacher/sowel-recipe-motion-light",
      type: "recipe",
      compatible: true,
      isOfficial: true,
      tier: "official",
    });
  });

  // ── connection (spec 243) ─────────────────────────────────────

  it("getStore serves the declarations of an integration, and drops a malformed block", () => {
    const settings = [{ key: "host", label: "Host", type: "text" as const, required: true }];
    const requires = [{ capability: "mqtt-broker", settings: { url: "host" } }];
    const connection = { name: { en: "Acme", fr: "Acmé" }, kind: "push" as const };
    setRegistry([
      recipeEntry({ id: "acme", type: "integration", settings, requires, connection }),
      recipeEntry({ id: "odd", type: "integration", connection: { name: "Odd" } as never }),
    ]);
    const store = manager.getStore();
    expect(store.find((e) => e.id === "acme")).toMatchObject({ settings, requires, connection });
    expect(store.find((e) => e.id === "odd")!.connection).toBeUndefined();
  });

  it("resolveConnection takes the registry first, then the manifest", () => {
    const own = { name: { en: "Own", fr: "Propre" } };
    const listed = { name: { en: "Listed", fr: "Listé" } };
    setRegistry([recipeEntry({ id: "acme", type: "integration", connection: listed })]);
    const manifest = { id: "acme", connection: own } as unknown as PluginManifest;
    expect(manager.resolveConnection(manifest)).toEqual(listed);
    expect(manager.resolveConnection({ ...manifest, id: "mine" })).toEqual(own);
    expect(manager.resolveConnection({ ...manifest, id: "bare", connection: undefined })).toBe(
      undefined,
    );
  });

  // ── resolvePackageCategory ────────────────────────────────────

  it("resolvePackageCategory returns undefined for integrations", () => {
    setRegistry([]);
    expect(
      manager.resolvePackageCategory({
        id: "zigbee2mqtt",
        name: "Zigbee2MQTT",
        version: "1.0.0",
        description: "x",
        icon: "Radio",
        repo: "mchacher/sowel-plugin-zigbee2mqtt",
        category: "lighting", // even a declared category is ignored
      }),
    ).toBeUndefined();
  });

  it("resolvePackageCategory: manifest category wins over registry", () => {
    setRegistry([recipeEntry({ category: "climate" })]);
    expect(
      manager.resolvePackageCategory({
        id: "motion-light",
        name: "Motion Light",
        version: "1.0.0",
        description: "x",
        icon: "Lightbulb",
        repo: "mchacher/sowel-recipe-motion-light",
        type: "recipe",
        category: "lighting",
      }),
    ).toBe("lighting");
  });

  it("resolvePackageCategory: falls back to the registry entry joined by id", () => {
    setRegistry([recipeEntry({ category: "lighting" })]);
    expect(
      manager.resolvePackageCategory({
        id: "motion-light",
        name: "Motion Light",
        version: "1.0.0",
        description: "x",
        icon: "Lightbulb",
        repo: "mchacher/sowel-recipe-motion-light",
        type: "recipe",
      }),
    ).toBe("lighting");
  });

  it("resolvePackageCategory: invalid manifest category falls through to registry", () => {
    setRegistry([recipeEntry({ category: "lighting" })]);
    expect(
      manager.resolvePackageCategory({
        id: "motion-light",
        name: "Motion Light",
        version: "1.0.0",
        description: "x",
        icon: "Lightbulb",
        repo: "mchacher/sowel-recipe-motion-light",
        type: "recipe",
        category: "disco",
      }),
    ).toBe("lighting");
  });

  it("resolvePackageCategory: recipe absent from registry with no category is 'other'", () => {
    setRegistry([]);
    expect(
      manager.resolvePackageCategory({
        id: "my-personal-recipe",
        name: "My Personal Recipe",
        version: "1.0.0",
        description: "x",
        icon: "Puzzle",
        repo: "jdupont/sowel-recipe-my-personal-recipe",
        type: "recipe",
      }),
    ).toBe("other");
  });

  it("resolvePackageCategory: invalid registry category with no manifest category is 'other'", () => {
    setRegistry([recipeEntry({ category: "disco" })]);
    expect(
      manager.resolvePackageCategory({
        id: "motion-light",
        name: "Motion Light",
        version: "1.0.0",
        description: "x",
        icon: "Lightbulb",
        repo: "mchacher/sowel-recipe-motion-light",
        type: "recipe",
      }),
    ).toBe("other");
  });
});

// ─── Spec 137 — Registry data guard: every recipe must be categorized ─────

describe("plugins/registry.json — recipe category guard (spec 137)", () => {
  it("every recipe entry carries a valid category", () => {
    const registryPath = resolve(import.meta.dirname ?? ".", "../../plugins/registry.json");
    const entries = JSON.parse(readFileSync(registryPath, "utf-8")) as RegistryEntry[];
    const recipes = entries.filter((e) => e.type === "recipe");
    expect(recipes.length).toBeGreaterThan(0);

    const uncategorized = recipes
      .filter((e) => !isRecipeCategory(e.category))
      .map((e) => `${e.id} (category: ${String(e.category)})`);
    expect(uncategorized, "recipe registry entries must declare a valid category").toEqual([]);
  });
});

/**
 * `getPackageDir` is the single place a package id becomes a path, and the
 * result is handed to rmSync({ recursive: true }), rename() and cpSync(), so an
 * id that escapes the packages root would not merely read the wrong file.
 */
describe("getPackageDir — the package-id boundary", () => {
  let dir: string;
  let cwd: string;
  let db: ReturnType<typeof createTestDb>;
  let manager: PackageManager;

  beforeEach(() => {
    cwd = process.cwd();
    dir = mkdtempSync(resolve(tmpdir(), "sowel-pkgdir-"));
    mkdirSync(resolve(dir, "plugins"), { recursive: true });
    process.chdir(dir);
    db = createTestDb();
    manager = new PackageManager(db, logger);
  });

  afterEach(() => {
    db.close();
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  });

  it("accepts the shapes the official registry actually uses", () => {
    // Underscores are not decoration here: panasonic_cc, legrand_energy and
    // netatmo_weather are all real ids, and a dash-only rule would have broken
    // every one of them.
    for (const id of ["zigbee2mqtt", "weather-forecast", "panasonic_cc", "legrand_energy", "a1"]) {
      expect(manager.getPackageDir(id)).toBe(resolve(process.cwd(), "plugins", id));
    }
  });

  it("refuses an id that would escape the packages root", () => {
    for (const id of ["..", "../etc", "../../etc/passwd", "/etc/passwd", ".", "a/b"]) {
      expect(() => manager.getPackageDir(id)).toThrow(/Invalid package id/);
    }
  });

  it("refuses an empty or oddly-shaped id rather than guessing", () => {
    for (const id of ["", " ", "-leading", "_leading", "Upper", "with space"]) {
      expect(() => manager.getPackageDir(id)).toThrow(/Invalid package id/);
    }
  });
});

/**
 * `repo` reaches the path of an authenticated outbound request to GitHub, so
 * its shape decides where that request goes.
 */
describe("the release a package is downloaded from (#1702)", () => {
  const REPO = "mchacher/sowel-plugin-test";

  let tmpDir: string;
  let originalCwd: string;
  let db: Database.Database;
  let manager: PackageManager;
  /** Published releases by tag, the newest last. */
  let releases: Map<string, { path: string; sha256: string; empty?: boolean }>;

  beforeEach(() => {
    originalCwd = process.cwd();
    tmpDir = mkdtempSync(resolve(tmpdir(), "sowel-pkg-release-"));
    mkdirSync(resolve(tmpDir, "plugins"));
    process.chdir(tmpDir);
    db = createTestDb();
    manager = new PackageManager(db, logger);
    releases = new Map();
    setRegistry([]);
    vi.stubGlobal("fetch", vi.fn(fakeGithub));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
    process.chdir(originalCwd);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  async function fakeGithub(input: URL | RequestInfo): Promise<Response> {
    const url = String(input);
    const asked = /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/releases\/(.+)$/.exec(
      url,
    )?.[1];
    if (asked) {
      const tag = asked === "latest" ? [...releases.keys()].at(-1) : asked.replace(/^tags\//, "");
      if (!tag || !releases.has(tag)) return new Response("{}", { status: 404 });
      return Response.json({
        tag_name: tag,
        assets: releases.get(tag)!.empty
          ? []
          : [
              {
                name: "sowel-plugin-test.tar.gz",
                browser_download_url: `https://dl.invalid/${tag}`,
              },
            ],
      });
    }
    const release = releases.get(url.replace("https://dl.invalid/", ""));
    if (!release) throw new Error(`Unexpected fetch: ${url}`);
    return new Response(readFileSync(release.path));
  }

  async function publish(version: string, tag = `v${version}`): Promise<string> {
    const src = mkdtempSync(resolve(tmpDir, "src-"));
    writeFileSync(
      resolve(src, "manifest.json"),
      JSON.stringify({
        id: "test-plugin",
        name: "Test",
        version,
        description: "test",
        icon: "Puzzle",
        repo: REPO,
      }),
    );
    const path = `${src}.tar.gz`;
    await buildTarball(src, path);
    const sha256 = sha256OfFile(path);
    releases.set(tag, { path, sha256 });
    return sha256;
  }

  function setRegistry(entries: RegistryEntry[]): void {
    Object.assign(manager, { registryCache: entries, registryCacheTime: Date.now() });
  }

  function register(version: string, sha256: string): void {
    setRegistry([
      {
        id: "test-plugin",
        name: "Test",
        description: "x",
        icon: "Puzzle",
        author: "mchacher",
        repo: REPO,
        owner: "mchacher",
        version,
        sha256,
        tags: [],
      },
    ]);
  }

  const packageDir = () => resolve(tmpDir, "plugins", "test-plugin");
  const loseFiles = () => rmSync(packageDir(), { recursive: true });
  const onDisk = () =>
    JSON.parse(readFileSync(resolve(packageDir(), "manifest.json"), "utf-8")).version as string;

  async function installPersonal(sha256: string): Promise<void> {
    await manager.addPersonalSource(REPO);
    await manager.installFromGitHub(REPO, { confirmed: true, expectedSha256: sha256 });
  }

  describe("a registry behind the latest release", () => {
    it("installs, then downloads again, the version of the registry", async () => {
      register("1.0.0", await publish("1.0.0"));
      await publish("2.0.0");

      await expect(manager.installFromGitHub(REPO)).resolves.toMatchObject({ version: "1.0.0" });
      loseFiles();
      await manager.downloadMissing("test-plugin");

      expect(onDisk()).toBe("1.0.0");
    });

    it("updates to the version of the registry", async () => {
      register("1.0.0", await publish("1.0.0"));
      await manager.installFromGitHub(REPO);
      register("1.1.0", await publish("1.1.0"));
      await publish("2.0.0");

      await expect(manager.updateFiles("test-plugin")).resolves.toMatchObject({ version: "1.1.0" });
      expect(onDisk()).toBe("1.1.0");
    });

    it("still refuses the version of the registry when its hash is another one", async () => {
      await publish("1.0.0");
      register("1.0.0", await publish("2.0.0"));

      await expect(manager.installFromGitHub(REPO)).rejects.toBeInstanceOf(ChecksumMismatchError);
    });

    it("names the version when its release is missing, and installs no other one", async () => {
      register("1.0.0", await publish("2.0.0"));

      const refused = expect(manager.installFromGitHub(REPO)).rejects;
      await refused.toBeInstanceOf(ReleaseNotFoundError);
      await expect(manager.installFromGitHub(REPO)).rejects.toThrow(
        /1\.0\.0 .*mchacher\/sowel-plugin-test/,
      );
      expect(manager.isInstalled("test-plugin")).toBe(false);
    });

    it("does not take a refusal of GitHub for a missing release", async () => {
      register("1.0.0", await publish("1.0.0"));
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("", { status: 403 })),
      );

      await expect(manager.installFromGitHub(REPO)).rejects.toThrow(/GitHub API error: 403/);
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("a personal package behind the latest release", () => {
    it.each([["v1.0.0"], ["1.0.0"]])("restores the pinned version, tagged %s", async (tag) => {
      await installPersonal(await publish("1.0.0", tag));
      await publish("2.0.0", tag.replace("1.0.0", "2.0.0"));
      loseFiles();

      await manager.downloadMissing("test-plugin");

      expect(onDisk()).toBe("1.0.0");
    });

    it.each([
      ["1.0.0", "first"],
      ["1.0 beta", "v1.0-beta"],
    ])("restores version %s from the latest release, tagged %s", async (version, tag) => {
      await installPersonal(await publish(version, tag));
      loseFiles();

      await manager.downloadMissing("test-plugin");

      expect(onDisk()).toBe(version);
    });

    it("restores from the latest release when the manifest kept the version of an older one", async () => {
      await publish("1.0.0");
      const src = resolve(tmpDir, "same-version.tar.gz");
      writeFileSync(
        resolve(tmpDir, "manifest.json"),
        JSON.stringify({
          id: "test-plugin",
          name: "Test",
          version: "1.0.0",
          description: "changed, version forgotten",
          icon: "Puzzle",
          repo: REPO,
        }),
      );
      await execFile("tar", ["-czf", src, "-C", tmpDir, "manifest.json"]);
      releases.set("v1.0.1", { path: src, sha256: sha256OfFile(src) });
      await installPersonal(sha256OfFile(src));
      loseFiles();

      await manager.downloadMissing("test-plugin");

      expect(onDisk()).toBe("1.0.0");
    });

    it("restores from the latest release when the one of the version holds no package", async () => {
      await installPersonal(await publish("1.0.0", "v1.0.1"));
      releases = new Map([["v1.0.0", { path: "", sha256: "", empty: true }], ...releases]);
      loseFiles();

      await manager.downloadMissing("test-plugin");

      expect(onDisk()).toBe("1.0.0");
    });

    it.each([
      ["is another version", async () => void (await publish("2.0.0"))],
      [
        "holds no package",
        async () => void releases.set("v2.0.0", { path: "", sha256: "", empty: true }),
      ],
      ["does not exist", async () => {}],
    ])("names the missing version when the latest release %s", async (_label, publishNext) => {
      await installPersonal(await publish("1.0.0"));
      releases.clear();
      await publishNext();
      loseFiles();

      const restore = manager.downloadMissing("test-plugin");

      await expect(restore).rejects.toBeInstanceOf(ReleaseNotFoundError);
      await expect(restore).rejects.toThrow(/Release 1\.0\.0 of mchacher\/sowel-plugin-test/);
      expect(existsSync(packageDir())).toBe(false);
    });

    it("refuses another archive published under the pinned version", async () => {
      await installPersonal(await publish("1.0.0"));
      const pinned = releases.get("v1.0.0");
      await publish("2.0.0");
      releases.set("v1.0.0", { ...pinned!, path: releases.get("v2.0.0")!.path });
      loseFiles();

      await expect(manager.downloadMissing("test-plugin")).rejects.toBeInstanceOf(
        ChecksumMismatchError,
      );
      expect(existsSync(packageDir())).toBe(false);
    });

    it("still offers and installs the latest release as an update", async () => {
      await installPersonal(await publish("1.0.0"));
      const sha256 = await publish("2.0.0");

      await expect(manager.checkUpdate("test-plugin")).rejects.toMatchObject({
        name: "PersonalPluginConfirmationRequiredError",
        version: "2.0.0",
        sha256,
      });
      await manager.updateFiles("test-plugin", { confirmed: true, expectedSha256: sha256 });

      expect(onDisk()).toBe("2.0.0");
    });
  });
});

describe("taggedReleaseUrl, the version-to-URL boundary (#1702)", () => {
  it("builds the URL of the release of a tag", () => {
    expect(PersonalSourceManager.taggedReleaseUrl("mchacher/sowel-plugin-x", "v1.2.0-rc.1")).toBe(
      "https://api.github.com/repos/mchacher/sowel-plugin-x/releases/tags/v1.2.0-rc.1",
    );
  });

  it("refuses a repository or a tag that would point the request elsewhere", () => {
    expect(() => PersonalSourceManager.taggedReleaseUrl("../../orgs/evil", "v1.0.0")).toThrow(
      /Invalid repository/,
    );
    for (const tag of [
      "",
      ".",
      "..",
      "../latest",
      "v1/../../x",
      "v1?x=1",
      "v1#x",
      "v1%2f..",
      "v1 ",
    ]) {
      expect(() => PersonalSourceManager.taggedReleaseUrl("a/b", tag)).toThrow(
        /Invalid release tag/,
      );
    }
  });
});

describe("latestReleaseUrl — the repo-to-URL boundary", () => {
  it("builds the release URL for a well-formed reference", () => {
    expect(PersonalSourceManager.latestReleaseUrl("mchacher/sowel-plugin-x")).toBe(
      "https://api.github.com/repos/mchacher/sowel-plugin-x/releases/latest",
    );
  });

  it("refuses a reference that would point the request elsewhere", () => {
    for (const repo of [
      "../../orgs/evil",
      "evil.com/x",
      "a/b/../../../etc",
      "user@evil.com/x",
      "a/b?x=1",
      "a/b#frag",
      "//evil.com/x",
      "",
    ]) {
      expect(() => PersonalSourceManager.latestReleaseUrl(repo)).toThrow(/Invalid repository/);
    }
  });

  it("agrees with isValidRepo, so there is one definition of the shape", () => {
    for (const repo of ["a/b", "mchacher/sowel", "../x", "no-slash", "a/b/c"]) {
      const valid = PersonalSourceManager.isValidRepo(repo);
      let built = true;
      try {
        PersonalSourceManager.latestReleaseUrl(repo);
      } catch {
        built = false;
      }
      expect(built).toBe(valid);
    }
  });
});
