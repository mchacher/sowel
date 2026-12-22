/**
 * Check the service catalog (spec 238): every entry passes the allowlist an
 * instance applies, and its digest is an index that carries both architectures.
 * Run in CI on every pull request, and by hand:
 *
 *   npx tsx scripts/services/check.ts            # everything
 *   npx tsx scripts/services/check.ts --offline  # without asking the registries
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { REQUIRED_ARCHITECTURES, validateCatalogEntry } from "../../src/services/manifest.js";
import type { ServiceCatalogEntry } from "../../src/shared/types.js";
import { architecturesOf } from "./upstream.js";

const FILE = resolve(import.meta.dirname, "../../services/registry.json");

const offline = process.argv.includes("--offline");
const entries = JSON.parse(readFileSync(FILE, "utf-8")) as ServiceCatalogEntry[];
let failed = false;
const seen = new Set<string>();

for (const entry of entries) {
  const errors = validateCatalogEntry(entry);
  if (seen.has(entry.id)) errors.push("id: declared twice");
  seen.add(entry.id);
  if (errors.length === 0 && !offline) {
    try {
      const found = await architecturesOf(entry.image, entry.digest);
      for (const arch of REQUIRED_ARCHITECTURES) {
        if (!found.includes(arch)) errors.push(`digest: no linux/${arch} image`);
      }
    } catch (err) {
      errors.push(`digest: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (errors.length > 0) failed = true;
  console.log(`${errors.length === 0 ? "✓" : "❌"} ${entry.id} ${entry.version}`);
  for (const error of errors) console.error(`   ${error}`);
}
process.exit(failed ? 1 : 0);
