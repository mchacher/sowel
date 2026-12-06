// Spec 230 (FR2) — the address of a Solite box, as Sowel accepts it.
//
// The box answers 403 to any `Host` header but a private IPv4 address,
// `localhost`, or its own name (`solite-<6 hex>`, alone or with a home
// suffix), so Sowel accepts exactly those, over plain `http`, with an optional
// port and nothing else: no path, no query, no credentials. Refusing the rest
// here also keeps the attach form from turning Sowel into a client of any
// address on the Internet.

const BOX_NAME = /^solite-[0-9a-f]{6}$/;
const NAME_SUFFIXES = ["", ".local", ".lan", ".home", ".home.arpa"];

/** True for an IPv4 address of `10/8`, `172.16/12`, `192.168/16` or `127/8` (the box's rule). */
export function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    if (n > 255) return false;
    octets.push(n);
  }
  const [a, b] = octets;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function isBoxName(host: string): boolean {
  return NAME_SUFFIXES.some(
    (suffix) => host.endsWith(suffix) && BOX_NAME.test(host.slice(0, host.length - suffix.length)),
  );
}

/**
 * The address in its stored form (`http://host[:port]`), or null when Sowel
 * does not accept it. A bare host is taken as `http://host`.
 */
export function normalizeAnnexAddress(input: string): string | null {
  // One trailing slash is what a copied address often carries: accepted.
  const raw = input.trim().replace(/\/$/, "");
  if (!raw || raw.length > 255) return null;
  const withScheme = raw.includes("://") ? raw : `http://${raw}`;
  if (!withScheme.toLowerCase().startsWith("http://")) return null;
  // `URL` would quietly drop a lone `?` or `#`, and normalise `\` to `/`.
  if (/[?#@\\\s]/.test(withScheme.slice("http://".length))) return null;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "http:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" || withScheme.slice("http://".length).includes("/")) return null;
  const host = url.hostname.toLowerCase();
  // `URL` rewrites the legacy IPv4 forms (`192.168.1` becomes `192.168.0.1`):
  // the host must be written as the box will read it.
  const written = withScheme.slice("http://".length).split(":")[0].toLowerCase();
  if (written !== host) return null;
  if (!(isPrivateIpv4(host) || host === "localhost" || isBoxName(host))) return null;
  return `http://${host}${url.port ? `:${url.port}` : ""}`;
}
