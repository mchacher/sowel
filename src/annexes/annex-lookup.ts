// Spec 230 (#1374): where a Solite box named by its host name really is.
//
// A box is IPv4 only and answers the mDNS `A` query but not `AAAA`: a lookup of
// any family, which `fetch` and `ws` make by default, waits 5 s for the answer
// that never comes. `fetch` takes no lookup option (that needs a dispatcher of
// `undici`, not a dependency of Sowel), so the name is resolved here, in IPv4
// only, and both the requests and the live socket go to the IP address found.
// The box's `Host` rule accepts its private IPv4 address as well as its name.

import dns from "node:dns";
import { isIPv4 } from "node:net";

/** A name not resolved within this time counts as not found. Apart from the box's time to answer. */
export const LOOKUP_TIMEOUT_MS = 5_000;

function lookupIpv4(host: string, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    dns.lookup(host, { family: 4 }, (err, ip) => {
      clearTimeout(timer);
      resolve(err ? null : ip);
    });
  });
}

/**
 * The stored address of a box (`http://host[:port]`) with its host as an IPv4
 * address, or null when the name was not found. Never throws for an address
 * `normalizeAnnexAddress` accepted. Not kept: the box may change IP address.
 */
export async function resolveAnnexAddress(
  address: string,
  timeoutMs = LOOKUP_TIMEOUT_MS,
): Promise<string | null> {
  const { hostname, port } = new URL(address);
  if (isIPv4(hostname)) return address;
  const ip = await lookupIpv4(hostname, timeoutMs);
  return ip === null ? null : `http://${ip}${port ? `:${port}` : ""}`;
}
