#!/usr/bin/env node
// Backfill `sha256` and `owner` fields in plugins/registry.json (spec 089 C1).
// For each entry, fetch the asset matching `sowel-*.tar.gz` of the GitHub release
// v<version> of the entry, download it, compute SHA256, and update the JSON in
// place. Write the new `version` in the entry first: Sowel downloads that release,
// not the latest one (#1702).
// An integration also gets the `settings` and `requires` of the manifest inside
// the tarball (spec 243), so its form is known before it is installed.
//
// Usage: node scripts/backfill-registry-sha256.mjs [id ...]
// The ids given are read again even when they already have a hash: this is what a
// new release needs.
//
// Idempotent: entries that already have a valid sha256 (and, for an integration,
// its settings) are skipped unless the env var FORCE=1 is set.

import { readFileSync, writeFileSync, createWriteStream, mkdtempSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { tmpdir } from "node:os";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REGISTRY_PATH = resolve(__dirname, "..", "plugins", "registry.json");
const SHA256_HEX = /^[a-f0-9]{64}$/i;

const wanted = new Set(process.argv.slice(2));
const forceAll = process.env.FORCE === "1";

const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf-8"));
const tmpRoot = mkdtempSync(resolve(tmpdir(), "sowel-backfill-"));

let updated = 0;
let skipped = 0;
let failed = 0;

const unknown = [...wanted].filter((id) => !registry.some((entry) => entry.id === id));
if (unknown.length > 0) {
  console.error(`Not in the registry: ${unknown.join(", ")}`);
  process.exit(1);
}

for (const entry of registry) {
  const force = forceAll || wanted.has(entry.id);
  // Backfill owner if missing — derive from repo.
  if (!entry.owner && entry.repo) {
    entry.owner = entry.repo.split("/")[0];
    updated++;
    console.log(`  ${entry.id}: owner = ${entry.owner}`);
  }

  const hashed = entry.sha256 && SHA256_HEX.test(entry.sha256);
  const declared = entry.type === "recipe" || Array.isArray(entry.settings);
  if (!force && hashed && declared) {
    skipped++;
    continue;
  }

  try {
    const apiUrl = `https://api.github.com/repos/${entry.repo}/releases/tags/v${entry.version}`;
    const releaseRes = await fetch(apiUrl, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!releaseRes.ok) {
      console.warn(
        `  ${entry.id}: GitHub API ${releaseRes.status} for v${entry.version} of ${entry.repo}, skipping`,
      );
      failed++;
      continue;
    }
    const release = await releaseRes.json();
    const asset = release.assets?.find(
      (a) => a.name.startsWith("sowel-") && a.name.endsWith(".tar.gz"),
    );
    if (!asset) {
      console.warn(
        `  ${entry.id}: no sowel-*.tar.gz asset in release v${entry.version} of ${entry.repo}`,
      );
      failed++;
      continue;
    }

    const tarballRes = await fetch(asset.browser_download_url);
    if (!tarballRes.ok || !tarballRes.body) {
      console.warn(`  ${entry.id}: download failed (${tarballRes.status})`);
      failed++;
      continue;
    }
    const tarballPath = resolve(tmpRoot, `${entry.id}.tar.gz`);
    await pipeline(tarballRes.body, createWriteStream(tarballPath));
    const sha256 = createHash("sha256").update(readFileSync(tarballPath)).digest("hex");
    // Only the settings are missing: they must come from the version the entry
    // names, and its archive can have been replaced.
    if (!force && hashed && sha256 !== entry.sha256) {
      console.warn(
        `  ${entry.id}: the archive of ${entry.version} is not the registered one, settings not copied`,
      );
      failed++;
      continue;
    }
    if (entry.type !== "recipe") {
      const manifest = JSON.parse(
        execFileSync("tar", ["-xzOf", tarballPath, "manifest.json"], { encoding: "utf-8" }),
      );
      entry.settings = manifest.settings ?? [];
      if (manifest.requires?.length) entry.requires = manifest.requires;
      else delete entry.requires;
    }
    entry.sha256 = sha256;
    updated++;
    console.log(`  ${entry.id}: sha256 = ${sha256.slice(0, 16)}…`);
  } catch (err) {
    console.warn(`  ${entry.id}: ${err.message}`);
    failed++;
  }
}

writeFileSync(REGISTRY_PATH, JSON.stringify(registry, null, 2) + "\n");
rmSync(tmpRoot, { recursive: true, force: true });

console.log("");
console.log(`Done: ${updated} updated, ${skipped} skipped, ${failed} failed.`);
if (failed > 0) {
  console.log(
    "Some entries could not be read. One without a valid sha256 is rejected at install time.",
  );
  process.exit(1);
}
