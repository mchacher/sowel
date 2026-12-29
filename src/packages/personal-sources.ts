import type Database from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type { PluginSource, SourceReleaseStatus } from "../shared/types.js";

/**
 * "owner/repo" — GitHub login + repository name.
 *
 * Exported as a source string so the route schemas can carry the same shape
 * without restating it. A `repo` reaches `resolve()` on the plugin directory
 * and is interpolated into a `api.github.com/repos/${repo}` URL, so the shape
 * is a security boundary, not a convenience.
 */
export const REPO_FORMAT_SOURCE = "^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$";
const REPO_FORMAT = new RegExp(REPO_FORMAT_SOURCE);
/** A tag as one path segment: no separator, no escape, never "." or "..". */
const TAG_FORMAT = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

const RELEASE_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour, same policy as the registry cache
/**
 * Wait after a lookup GitHub did not answer. The lists read the cache on every
 * page load: without a wait, each read asks again and keeps the house above the
 * 60 anonymous requests an hour GitHub allows per address (#1686).
 */
const FAILED_LOOKUP_RETRY_MS = 10 * 60 * 1000;

/** Latest release of a personal source, as needed by the store and update checks. */
export interface PersonalRelease {
  /** Version derived from the release tag (leading "v" stripped). */
  version: string;
}

interface SourceRow {
  repo: string;
  added_at: string;
}

interface ReleaseCacheEntry {
  /** Last known release. Kept when a later lookup gets no answer. */
  release: PersonalRelease | undefined;
  /** What the last lookup said. */
  status: SourceReleaseStatus;
  time: number;
}

/**
 * Personal plugin sources (spec 136) — GitHub repos added by an admin as
 * additional plugin sources, outside the central registry. Owns the
 * `plugin_sources` table and a cached view of each source's latest
 * GitHub release. Trust is TOFU-based and enforced by PackageManager;
 * this class only answers "which repos, which latest release".
 */
export class PersonalSourceManager {
  private db: Database.Database;
  private logger: Logger;
  private stmts: ReturnType<typeof this.prepareStatements>;
  private releaseCache = new Map<string, ReleaseCacheEntry>();
  private refreshing = new Set<string>();

  constructor(db: Database.Database, logger: Logger) {
    this.db = db;
    this.logger = logger.child({ module: "personal-sources" });
    this.stmts = this.prepareStatements();
  }

  private prepareStatements() {
    return {
      getAll: this.db.prepare("SELECT * FROM plugin_sources ORDER BY added_at"),
      getByRepo: this.db.prepare<[string]>("SELECT * FROM plugin_sources WHERE repo = ?"),
      insert: this.db.prepare(
        "INSERT INTO plugin_sources (repo, added_at) VALUES (@repo, @addedAt)",
      ),
      remove: this.db.prepare<[string]>("DELETE FROM plugin_sources WHERE repo = ?"),
    };
  }

  /** True if `repo` is a syntactically valid "owner/repo". */
  static isValidRepo(repo: string): boolean {
    return REPO_FORMAT.test(repo);
  }

  /** True if `tag` can stand as one segment of a URL path. */
  static isValidTag(tag: string): boolean {
    return TAG_FORMAT.test(tag);
  }

  /**
   * The GitHub API URL for a repository's releases.
   *
   * The one place a repo reference becomes a URL, and therefore the one place
   * it is checked. `repo` is interpolated into the path of an authenticated
   * outbound request, so a value like `../../orgs/x` or one carrying a `@`
   * points the request somewhere else entirely. Callers hold a repo they
   * believe is valid; this makes that belief a check rather than an assumption,
   * on the request itself where it matters.
   */
  private static releasesUrl(repo: string): string {
    if (!REPO_FORMAT.test(repo)) {
      throw new Error(`Invalid repository format "${repo}" (expected owner/repo)`);
    }
    return `https://api.github.com/repos/${repo}/releases`;
  }

  /** The GitHub API URL for a repository's latest release. */
  static latestReleaseUrl(repo: string): string {
    return `${PersonalSourceManager.releasesUrl(repo)}/latest`;
  }

  /**
   * The GitHub API URL for the release of a tag (#1702). The tag comes from the
   * registry or from a package's own manifest: checked like the repository.
   */
  static taggedReleaseUrl(repo: string, tag: string): string {
    const releases = PersonalSourceManager.releasesUrl(repo);
    if (!PersonalSourceManager.isValidTag(tag)) {
      throw new Error(`Invalid release tag "${tag}"`);
    }
    return `${releases}/tags/${encodeURIComponent(tag)}`;
  }

  /** All sources, enriched with the cached latest release version (no network). */
  list(): PluginSource[] {
    const rows = this.stmts.getAll.all() as SourceRow[];
    return rows.map((row) => {
      this.getCachedRelease(row.repo); // refreshes a stale entry in the background
      return this.describe(row.repo, row.added_at);
    });
  }

  /** A source as the API sends it, from the cache alone. */
  private describe(repo: string, addedAt: string): PluginSource {
    const entry = this.releaseCache.get(repo);
    return {
      repo,
      addedAt,
      releaseStatus: entry?.status ?? "not_checked",
      ...(entry?.release ? { latestVersion: entry.release.version } : {}),
    };
  }

  /** Membership test — the branch point for the personal install path. */
  has(repo: string): boolean {
    return !!this.stmts.getByRepo.get(repo);
  }

  /**
   * Add a source. Validates format and duplicates; the registry-overlap
   * check lives in PackageManager (which owns the registry view).
   * Probes the latest release best-effort so the caller can tell the
   * user whether the source is installable yet.
   */
  async add(repo: string): Promise<PluginSource> {
    if (!PersonalSourceManager.isValidRepo(repo)) {
      throw new Error(`Invalid repository format "${repo}" (expected owner/repo)`);
    }
    if (this.has(repo)) {
      throw new Error(`Source "${repo}" is already added`);
    }

    const addedAt = new Date().toISOString();
    this.stmts.insert.run({ repo, addedAt });
    this.logger.info({ repo }, "Personal source added");

    await this.fetchLatestRelease(repo);
    return this.describe(repo, addedAt);
  }

  /** Remove a source. Installed packages from it are left untouched. */
  remove(repo: string): void {
    const result = this.stmts.remove.run(repo);
    if (result.changes === 0) {
      throw new Error(`Source "${repo}" is not in the list`);
    }
    this.releaseCache.delete(repo);
    this.logger.info({ repo }, "Personal source removed");
  }

  /**
   * Cached latest release for a source (sync). When the cache is stale,
   * returns the stale value and triggers a background refresh — same
   * pattern as the registry cache.
   */
  getCachedRelease(repo: string): PersonalRelease | undefined {
    const entry = this.releaseCache.get(repo);
    if (!this.isFresh(entry)) this.refreshInBackground(repo);
    return entry?.release;
  }

  private isFresh(entry: ReleaseCacheEntry | undefined): boolean {
    if (!entry) return false;
    const ttl = entry.status === "unavailable" ? FAILED_LOOKUP_RETRY_MS : RELEASE_CACHE_TTL_MS;
    return Date.now() - entry.time < ttl;
  }

  /**
   * Record the version just installed as the known release, and re-probe
   * the repo in the background. Called after an install or update: those
   * paths download `releases/latest` live, so once they succeed the cache,
   * which may still hold whatever release was current up to an hour ago, is
   * known to be behind reality. Leaving it in place would offer an "update"
   * to the older release the user just leapfrogged; dropping it would lose a
   * known release when GitHub does not answer the new lookup (#1686).
   */
  recordInstalled(repo: string, version: string): void {
    this.remember(repo, "available", { version });
    this.refreshInBackground(repo);
  }

  /**
   * Fetch the latest release of a repo from the GitHub API and update
   * the cache with what GitHub said. Never throws. Returns undefined when
   * this lookup found no installable release.
   *
   * Only a 404 means "no release", a normal state for a source added before
   * its first publication. A refusal (403, 429), a server error or a network
   * error says nothing about the repository: the release already known stays.
   */
  async fetchLatestRelease(repo: string): Promise<PersonalRelease | undefined> {
    try {
      const res = await fetch(PersonalSourceManager.latestReleaseUrl(repo), {
        headers: { Accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        this.logger.warn({ repo, status: res.status }, "Personal source release lookup failed");
        if (res.status === 404) this.remember(repo, "none", undefined);
        else this.rememberFailure(repo);
        return undefined;
      }
      const release = (await res.json()) as {
        tag_name?: string;
        assets?: { name: string }[];
      };
      const asset = release.assets?.find(
        (a) => a.name.startsWith("sowel-") && a.name.endsWith(".tar.gz"),
      );
      if (!release.tag_name || !asset) {
        this.logger.warn(
          { repo, tag: release.tag_name ?? null },
          "Personal source release has no sowel-*.tar.gz asset",
        );
        this.remember(repo, "no_package", undefined);
        return undefined;
      }
      const parsed: PersonalRelease = {
        version: release.tag_name.replace(/^v/, ""),
      };
      this.remember(repo, "available", parsed);
      return parsed;
    } catch (err) {
      this.logger.warn({ err, repo }, "Personal source release lookup error");
      this.rememberFailure(repo);
      return undefined;
    }
  }

  private remember(
    repo: string,
    status: SourceReleaseStatus,
    release: PersonalRelease | undefined,
  ): void {
    this.releaseCache.set(repo, { release, status, time: Date.now() });
  }

  private rememberFailure(repo: string): void {
    this.remember(repo, "unavailable", this.releaseCache.get(repo)?.release);
  }

  /**
   * Refresh all sources' release info. `force` ignores the cache TTL.
   * `spareFailed` still leaves out the sources whose last lookup failed less
   * than 10 minutes ago, for a check nobody asked for (#1686).
   */
  async refreshAll(force = false, { spareFailed = false } = {}): Promise<void> {
    const rows = this.stmts.getAll.all() as SourceRow[];
    for (const row of rows) {
      const entry = this.releaseCache.get(row.repo);
      const failed = entry?.status === "unavailable";
      if ((!force || (spareFailed && failed)) && this.isFresh(entry)) continue;
      await this.fetchLatestRelease(row.repo);
    }
  }

  private refreshInBackground(repo: string): void {
    if (this.refreshing.has(repo)) return;
    this.refreshing.add(repo);
    this.fetchLatestRelease(repo)
      .catch(() => {
        // Already logged in fetchLatestRelease.
      })
      .finally(() => {
        this.refreshing.delete(repo);
      });
  }
}
