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

const FILE = resolve(import.meta.dirname, "../../services/registry.json");
const INDEX_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
];

/** Architectures of an image index, asked anonymously to its registry. */
async function architecturesOf(image: string, digest: string): Promise<string[]> {
  const [host, ...rest] = image.split("/");
  const repository = rest.join("/");
  const registry = host === "docker.io" ? "registry-1.docker.io" : host;
  const url = `https://${registry}/v2/${repository}/manifests/${digest}`;
  const headers: Record<string, string> = { Accept: INDEX_TYPES.join(", ") };

  let res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (res.status === 401) {
    const challenge = res.headers.get("www-authenticate") ?? "";
    const field = (name: string) => new RegExp(`${name}="([^"]+)"`).exec(challenge)?.[1] ?? "";
    const auth = new URL(field("realm"));
    auth.searchParams.set("service", field("service"));
    auth.searchParams.set("scope", `repository:${repository}:pull`);
    const token = (await (await fetch(auth, { signal: AbortSignal.timeout(20_000) })).json()) as {
      token?: string;
      access_token?: string;
    };
    headers.Authorization = `Bearer ${token.token ?? token.access_token ?? ""}`;
    res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  }
  if (!res.ok) throw new Error(`the registry answered ${res.status} for this digest`);
  const type = res.headers.get("content-type")?.split(";")[0] ?? "";
  if (!INDEX_TYPES.includes(type)) throw new Error(`the digest is not an index (${type})`);
  const index = (await res.json()) as {
    manifests: Array<{ platform?: { os?: string; architecture?: string } }>;
  };
  return index.manifests
    .filter((m) => m.platform?.os === "linux")
    .map((m) => m.platform?.architecture ?? "");
}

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
