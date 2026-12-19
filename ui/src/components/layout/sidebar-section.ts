import { ADMIN_NAV_ITEMS } from "./admin-nav-items";
import { isUsageEquipmentPage } from "../../lib/equipment-origin";

export type SidebarSection = "maison" | "modes" | "analyse" | "energy" | "admin";

const ADMIN_ROUTES = ADMIN_NAV_ITEMS.map((item) => item.to);

/**
 * The sidebar section a route belongs to. An equipment page belongs to Maison
 * (spec 196, pr9-retour) unless it was opened from an Administration list (the
 * equipments or the devices), which `state.from` says.
 */
export function getSectionForPath(pathname: string, state?: unknown): SidebarSection | null {
  if (pathname.startsWith("/home") || isUsageEquipmentPage(pathname, state)) return "maison";
  if (pathname.startsWith("/modes")) return "modes";
  if (pathname.startsWith("/analyse")) return "analyse";
  if (pathname.startsWith("/energy")) return "energy";
  if (ADMIN_ROUTES.some((r) => pathname.startsWith(r))) return "admin";
  return null;
}

/**
 * Whether an Analyse route is carried by an item of the open submenu. The bare
 * workspace is the « New chart » item, a saved chart its own item: the section
 * header then takes the parent style, without a highlight of its own (#1419).
 */
export function isAnalyseSubRoute(pathname: string): boolean {
  return pathname === "/analyse" || pathname.startsWith("/analyse/");
}
