/**
 * The recipes published today, as an installation has them: the release files the
 * registry names, checked against its fingerprints.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

export interface RegistryEntry {
  id: string;
  type: "integration" | "recipe";
  repo: string;
  version: string;
  sha256: string;
}

export const registryOf = (root: string): RegistryEntry[] =>
  JSON.parse(readFileSync(join(root, "plugins/registry.json"), "utf8")) as RegistryEntry[];

/** GitHub fails now and then: three tries, one second then three apart. */
async function download(url: string): Promise<Buffer> {
  for (const wait of [1000, 3000, 0]) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (err) {
      if (wait === 0) throw err;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
  throw new Error(url);
}

/** The folder of an extracted package, downloaded once per version. */
async function fetchPackage(entry: RegistryEntry, cache: string): Promise<string> {
  const { id, repo, version, sha256 } = entry;
  const dir = join(cache, `${id}-${version}-${sha256.slice(0, 12)}`);
  if (existsSync(dir)) return dir;

  const url = `https://github.com/${repo}/releases/download/v${version}/${basename(repo)}-${version}.tar.gz`;
  const bytes = await download(url);
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== sha256)
    throw new Error(`${id} ${version}: the registry says ${sha256}, the file is ${actual}`);

  const partial = `${dir}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  const file = `${dir}.tar.gz`;
  writeFileSync(file, bytes);
  execFileSync("tar", ["-xzf", file, "-C", partial]);
  rmSync(file);
  if (!existsSync(join(partial, "manifest.json")))
    throw new Error(`${id} ${version}: no manifest.json`);
  renameSync(partial, dir);
  return dir;
}

export async function publishedRecipes(root: string, cache: string): Promise<string[]> {
  mkdirSync(cache, { recursive: true });
  const recipes = registryOf(root).filter((entry) => entry.type === "recipe");
  return Promise.all(recipes.map((entry) => fetchPackage(entry, cache)));
}
