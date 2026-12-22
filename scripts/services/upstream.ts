/**
 * What the image registries say about a service of the catalog (spec 238): the
 * architectures of a digest, the newest version published, and its digest.
 * Shared by `check.ts` and `update.ts`.
 */

import type { ServiceCatalogEntry } from "../../src/shared/types.js";

const INDEX_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
];

/** Ask an image's registry anonymously, with the token it wants for a public image. */
async function ask(image: string, path: string, method = "GET"): Promise<Response> {
  const [host, ...rest] = image.split("/");
  const repository = rest.join("/");
  const registry = host === "docker.io" ? "registry-1.docker.io" : host;
  const url = `https://${registry}/v2/${repository}/${path}`;
  const headers: Record<string, string> = { Accept: INDEX_TYPES.join(", ") };
  const send = () => fetch(url, { method, headers, signal: AbortSignal.timeout(20_000) });

  let res = await send();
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
    res = await send();
  }
  if (!res.ok) throw new Error(`the registry answered ${res.status} for ${path}`);
  return res;
}

function assertIndex(res: Response): void {
  const type = res.headers.get("content-type")?.split(";")[0] ?? "";
  if (!INDEX_TYPES.includes(type)) throw new Error(`the digest is not an index (${type})`);
}

/** Linux architectures of an image index. */
export async function architecturesOf(image: string, digest: string): Promise<string[]> {
  const res = await ask(image, `manifests/${digest}`);
  assertIndex(res);
  const index = (await res.json()) as {
    manifests: Array<{ platform?: { os?: string; architecture?: string } }>;
  };
  return index.manifests
    .filter((m) => m.platform?.os === "linux")
    .map((m) => m.platform?.architecture ?? "");
}

/** The digest a tag points at today. */
export async function digestOf(image: string, tag: string): Promise<string> {
  const res = await ask(image, `manifests/${tag}`, "HEAD");
  assertIndex(res);
  const digest = res.headers.get("docker-content-digest");
  if (!digest) throw new Error(`the registry gave no digest for ${tag}`);
  return digest;
}

/** Every tag of an image, page after page. */
export async function tagsOf(image: string): Promise<string[]> {
  const tags: string[] = [];
  let last = "";
  for (let page = 0; page < 50; page++) {
    const query = last ? `&last=${encodeURIComponent(last)}` : "";
    const res = await ask(image, `tags/list?n=1000${query}`);
    const found = ((await res.json()) as { tags: string[] | null }).tags ?? [];
    tags.push(...found);
    if (found.length === 0 || !res.headers.get("link")) return tags;
    last = found[found.length - 1];
  }
  throw new Error("too many pages of tags");
}

const STABLE = /^(\d+)\.(\d+)\.(\d+)$/;

function parse(version: string): number[] | null {
  const match = STABLE.exec(version);
  return match ? match.slice(1).map(Number) : null;
}

function compare(a: number[], b: number[]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/**
 * The newest stable version among the tags, when it is newer than `current`.
 * `suffix` is what this image's tags carry after the version ("-alpine").
 */
export function newerVersion(tags: string[], current: string, suffix = ""): string | null {
  const from = parse(current);
  if (!from) throw new Error(`"${current}" is not a plain x.y.z version`);
  // The version in the catalog was published: without its tag, the image names
  // them another way, and "up to date" would be wrong for ever.
  if (!tags.includes(current + suffix)) throw new Error(`no tag "${current}${suffix}"`);
  let best = from;
  for (const tag of tags) {
    if (!tag.endsWith(suffix)) continue;
    const version = parse(tag.slice(0, tag.length - suffix.length));
    if (version && compare(version, best) > 0) best = version;
  }
  return best === from ? null : best.join(".");
}

/** The entry's own version moves by the same step as the program's. */
export function nextEntryVersion(entryVersion: string, from: string, to: string): string {
  const [own, a, b] = [parse(entryVersion), parse(from), parse(to)];
  if (!own || !a || !b) throw new Error("versions must be plain x.y.z");
  if (b[0] !== a[0]) return `${own[0] + 1}.0.0`;
  if (b[1] !== a[1]) return `${own[0]}.${own[1] + 1}.0`;
  return `${own[0]}.${own[1]}.${own[2] + 1}`;
}

/** The catalog entry, moved to `to`. */
export function movedEntry(
  entry: ServiceCatalogEntry,
  to: string,
  digest: string,
): ServiceCatalogEntry {
  return {
    ...entry,
    version: nextEntryVersion(entry.version, entry.upstreamVersion, to),
    upstreamVersion: to,
    digest,
  };
}

/** The catalog file with one entry moved: three values change, the layout stays. */
export function moveInFile(text: string, entry: ServiceCatalogEntry, to: string, digest: string) {
  const moved = movedEntry(entry, to, digest);
  const start = text.indexOf(`"id": "${entry.id}"`);
  let tail = text.slice(start);
  for (const key of ["version", "upstreamVersion", "digest"] as const) {
    tail = tail.replace(`"${key}": "${entry[key]}"`, `"${key}": "${moved[key]}"`);
  }
  const result = text.slice(0, start) + tail;
  const read = (JSON.parse(result) as ServiceCatalogEntry[]).find((e) => e.id === entry.id);
  if (start === -1 || JSON.stringify(read) !== JSON.stringify(moved)) {
    throw new Error(`${entry.id}: its versions were not found where expected in the catalog`);
  }
  return result;
}
