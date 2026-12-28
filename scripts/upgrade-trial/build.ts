/** The two versions to compare: a checkout as it stands, or a tag, built aside. */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "../..");
/** Outside git, kept from one run to the next. */
export const CACHE = join(ROOT, "node_modules/.cache/upgrade-trial");

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });

/**
 * The last version published before this commit: what installations update from.
 * On the commit of a release, the one before it.
 */
export function latestRelease(): string {
  try {
    return git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "HEAD^").trim();
  } catch {
    throw new Error("No release tag before this commit: git fetch --tags, with the whole history");
  }
}

const newest = (dir: string): number =>
  Math.max(
    ...readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => statSync(join(f.parentPath, f.name)).mtimeMs),
  );

function build(root: string): void {
  console.log(`Building ${root}`);
  execFileSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc")], {
    cwd: root,
    stdio: "inherit",
  });
}

function checkoutOf(tag: string): string {
  const root = join(CACHE, tag);
  if (existsSync(join(root, "dist/index.js"))) return root;
  const partial = `${root}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  const archive = execFileSync("git", ["archive", tag], {
    cwd: ROOT,
    maxBuffer: 512 * 1024 * 1024,
  });
  execFileSync("tar", ["-x", "-C", partial], { input: archive });
  const lock = (dir: string) => readFileSync(join(dir, "package-lock.json"), "utf8");
  if (lock(partial) === lock(ROOT)) {
    symlinkSync(join(ROOT, "node_modules"), join(partial, "node_modules"));
  } else {
    execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: partial, stdio: "inherit" });
  }
  build(partial);
  rmSync(root, { recursive: true, force: true });
  renameSync(partial, root);
  return root;
}

/** A folder, or a tag of this repository. */
export function versionAt(where: string): string {
  const folder = resolve(where);
  if (!existsSync(join(folder, "package.json"))) return checkoutOf(where);
  if (!existsSync(join(folder, "node_modules")))
    throw new Error(`${folder}: run npm ci there first`);
  const built = join(folder, "dist/index.js");
  if (!existsSync(built) || statSync(built).mtimeMs < newest(join(folder, "src"))) build(folder);
  return folder;
}
