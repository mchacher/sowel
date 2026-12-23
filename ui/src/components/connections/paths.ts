export const CONNECTIONS = "/connections";
export const CATALOGUE = "/connections/add";
export const integrationPath = (id: string) => `/connections/${encodeURIComponent(id)}`;
export const addPath = (id: string) => `/connections/add/${encodeURIComponent(id)}`;
export const servicePath = (id: string) => `/connections/services/${id}`;
export const externalPath = (key: string) => `/connections/services/external/${key}`;

/** Where an address of the Integrations, Plugins or Services pages leads now (spec 243). */
export function formerPath(pathname: string, search: string): string {
  const query = new URLSearchParams(search);
  const service = /^\/services\/(.+)$/.exec(pathname);
  if (service) return `/connections/services/${service[1]}${search}`;
  // A return from a maker's site begun before the update (spec 212).
  const plugin = query.get("open") ?? query.get("plugin");
  query.delete("open");
  query.delete("plugin");
  const rest = query.size > 0 ? `?${query}` : "";
  return `/connections${plugin ? `/${encodeURIComponent(plugin)}` : ""}${rest}`;
}
