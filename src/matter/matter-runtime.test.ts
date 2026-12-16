import { describe, it, expect, afterEach } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadMatterJs, prepareStorageDir } from "./matter-runtime.js";
import { silentLogger } from "../test-helpers/matter.js";

// Spec 236 — the Matter storage holds fabric keys and pairing codes: owner only.

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const mode = (path: string) => statSync(path).mode & 0o777;

describe("matter storage directory", () => {
  it("is created owner-only, nested levels included", () => {
    const root = mkdtempSync(join(tmpdir(), "sowel-matter-perm-"));
    made.push(root);
    const dir = join(root, "a", "sowel-matter");
    prepareStorageDir(dir);
    expect(mode(dir)).toBe(0o700);
  });

  it("is tightened when it already exists with looser permissions", () => {
    const root = mkdtempSync(join(tmpdir(), "sowel-matter-perm-"));
    made.push(root);
    const dir = join(root, "sowel-matter");
    mkdirSync(dir, { mode: 0o755 });
    chmodSync(dir, 0o755);
    expect(mode(dir)).toBe(0o755);
    prepareStorageDir(dir);
    expect(mode(dir)).toBe(0o700);
  });

  it("is tightened at each start of the library", async () => {
    const root = mkdtempSync(join(tmpdir(), "sowel-matter-perm-"));
    made.push(root);
    chmodSync(root, 0o755);
    await loadMatterJs(silentLogger, root);
    expect(mode(root)).toBe(0o700);
  });
});
