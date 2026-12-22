/**
 * Look for new versions of the programs behind the service catalog (spec 238),
 * and move an entry to its newest one. Run every week by the "Services"
 * workflow, which opens the pull requests, and by hand:
 *
 *   npx tsx scripts/services/update.ts                 # ids of the services with a newer version
 *   npx tsx scripts/services/update.ts zigbee2mqtt     # move this entry, print from, to and changelog
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ServiceCatalogEntry } from "../../src/shared/types.js";
import { digestOf, moveInFile, newerVersion, tagsOf } from "./upstream.js";

const FILE = resolve(import.meta.dirname, "../../services/registry.json");
/**
 * Images whose tags carry more than the version. Mosquitto publishes 2.1.x as
 * `2.1.4-alpine` only, and its plain `2.0.x` tags are another variant.
 */
const TAG_SUFFIX: Record<string, string> = { mosquitto: "-alpine" };

const text = readFileSync(FILE, "utf-8");
const entries = JSON.parse(text) as ServiceCatalogEntry[];
const id = process.argv[2];

if (!id) {
  // One registry that does not answer must not hide the news of the others.
  for (const entry of entries) {
    try {
      const to = newerVersion(
        await tagsOf(entry.image),
        entry.upstreamVersion,
        TAG_SUFFIX[entry.id],
      );
      console.error(`${entry.id} ${entry.upstreamVersion}: ${to ?? "up to date"}`);
      if (to) console.log(entry.id);
    } catch (err) {
      console.error(`❌ ${entry.id}: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    }
  }
} else {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no service "${id}" in the catalog`);
  const to = newerVersion(await tagsOf(entry.image), entry.upstreamVersion, TAG_SUFFIX[entry.id]);
  if (!to) throw new Error(`${id} ${entry.upstreamVersion} is already the newest version`);
  writeFileSync(
    FILE,
    moveInFile(text, entry, to, await digestOf(entry.image, to + (TAG_SUFFIX[entry.id] ?? ""))),
  );
  console.log(
    JSON.stringify({
      name: entry.name,
      from: entry.upstreamVersion,
      to,
      changelog: entry.changelog,
    }),
  );
}
