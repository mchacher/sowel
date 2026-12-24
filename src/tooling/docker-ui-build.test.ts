import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/**
 * The UI imports files that live outside `ui/`, and the image builds it in a
 * stage that holds only what the Dockerfile copies there. No pull request builds
 * the image: v1.100.0 and v1.102.0 were tagged, then failed on a missing file.
 */

const ROOT = resolve(import.meta.dirname, "../..");
const UI = join(ROOT, "ui");
const IMPORT = /(?:\bfrom|\bimport|\bimport\()\s*["'](\.{1,2}\/[^"']+)["']/g;

/** What the `ui-build` stage copies from the repository, `ui/` aside. */
function copiedPaths(): string[] {
  const dockerfile = readFileSync(join(ROOT, "Dockerfile"), "utf-8");
  const stage = /^FROM \S+ AS ui-build$([\s\S]*?)^FROM /m.exec(dockerfile)?.[1] ?? "";
  return [...stage.matchAll(/^COPY (?!--)(.+)$/gm)]
    .flatMap(([, args]) => args.trim().split(/\s+/).slice(0, -1))
    .filter((path) => !path.startsWith("ui/"));
}

/** What the sources of the UI import from outside `ui/`, by importing file. */
function outsideImports(): { file: string; path: string }[] {
  return readdirSync(join(UI, "src"), { recursive: true, encoding: "utf-8" })
    .filter((name) => /\.(tsx?|css)$/.test(name))
    .flatMap((name) => {
      const file = join(UI, "src", name);
      return [...readFileSync(file, "utf-8").matchAll(IMPORT)]
        .map(([, target]) => resolve(dirname(file), target))
        .filter((target) => relative(UI, target).startsWith(".."))
        .map((target) => ({ file: relative(ROOT, file), path: relative(ROOT, target) }));
    });
}

describe("the image's UI build", () => {
  const copied = copiedPaths();
  const imports = outsideImports();

  it("copies every file the UI imports from outside its folder", () => {
    const missing = imports.filter(
      ({ path }) => !copied.some((c) => path === c || (c.endsWith("/") && path.startsWith(c))),
    );
    expect(missing).toEqual([]);
  });

  it("reads the imports and the stage it checks", () => {
    const paths = imports.map(({ path }) => path);
    expect(paths).toContain("plugins/registry.json");
    expect(paths.some((path) => path.startsWith("src/shared/"))).toBe(true);
    expect(paths.some((path) => path.startsWith("design-system/"))).toBe(true);
    for (const path of copied) {
      expect(existsSync(join(ROOT, path)), path).toBe(true);
      expect(statSync(join(ROOT, path)).isDirectory(), path).toBe(path.endsWith("/"));
    }
  });
});
