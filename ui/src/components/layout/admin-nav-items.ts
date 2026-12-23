import {
  House,
  Map,
  Box,
  Radio,
  Calendar,
  ChefHat,
  ReceiptText,
  Sun,
  Plug,
  Router,
  Package,
  Send,
  Server,
  Bell,
  Users,
  CircleArrowUp,
  DatabaseBackup,
  ScrollText,
  type LucideIcon,
} from "lucide-react";

/** The four groups of the Administration block (spec 220), in display order. */
export type AdminNavGroup = "property" | "energy" | "connections" | "system";

export const ADMIN_NAV_GROUPS: { id: AdminNavGroup; labelKey: string }[] = [
  { id: "property", labelKey: "nav.group.property" },
  { id: "energy", labelKey: "nav.group.energy" },
  { id: "connections", labelKey: "nav.group.connections" },
  { id: "system", labelKey: "nav.group.system" },
];

export interface AdminNavItem {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  group: AdminNavGroup;
  /** Mirrors the AdminRoute gating in App.tsx — non-admin users can still
   *  consult equipments and zones, so those entries stay visible to them. */
  adminOnly: boolean;
}

/** Single source of truth for the Administration navigation, rendered by both
 *  the desktop Sidebar and the mobile drawer so the two menus cannot drift.
 *  Kept in display order, group after group. */
export const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  { to: "/house", labelKey: "nav.house", icon: House, group: "property", adminOnly: true },
  { to: "/zones", labelKey: "nav.zones", icon: Map, group: "property", adminOnly: false },
  { to: "/equipments", labelKey: "nav.equipments", icon: Box, group: "property", adminOnly: false },
  { to: "/devices", labelKey: "nav.devices", icon: Radio, group: "property", adminOnly: true },
  { to: "/calendar", labelKey: "nav.calendar", icon: Calendar, group: "property", adminOnly: true },
  // Spec 242 — the automations of the house, out of the Plugins page.
  { to: "/recipes", labelKey: "nav.recipes", icon: ChefHat, group: "property", adminOnly: true },
  {
    to: "/contract",
    labelKey: "nav.contract",
    icon: ReceiptText,
    group: "energy",
    adminOnly: true,
  },
  { to: "/solar", labelKey: "nav.solar", icon: Sun, group: "energy", adminOnly: true },
  {
    to: "/integrations",
    labelKey: "nav.integrations",
    icon: Plug,
    group: "connections",
    adminOnly: true,
  },
  { to: "/plugins", labelKey: "nav.plugins", icon: Package, group: "connections", adminOnly: true },
  // Spec 238 — the services Sowel runs beside itself.
  {
    to: "/services",
    labelKey: "nav.services",
    icon: Server,
    group: "connections",
    adminOnly: true,
  },
  // Spec 230 — Solite boxes attached to this Sowel.
  { to: "/solite", labelKey: "nav.annexes", icon: Router, group: "connections", adminOnly: true },
  {
    to: "/mqtt-publishers",
    labelKey: "nav.mqttPublishers",
    icon: Send,
    group: "connections",
    adminOnly: true,
  },
  {
    to: "/notification-publishers",
    labelKey: "nav.notificationPublishers",
    icon: Bell,
    group: "connections",
    adminOnly: true,
  },
  { to: "/users", labelKey: "nav.users", icon: Users, group: "system", adminOnly: true },
  {
    to: "/version",
    labelKey: "nav.version",
    icon: CircleArrowUp,
    group: "system",
    adminOnly: true,
  },
  {
    to: "/backup",
    labelKey: "nav.backup",
    icon: DatabaseBackup,
    group: "system",
    adminOnly: true,
  },
  { to: "/logs", labelKey: "nav.logs", icon: ScrollText, group: "system", adminOnly: true },
];

/** Items a given user may navigate to. Admins get the full list; other roles
 *  only the consultation pages (equipments, zones). */
export function visibleAdminNavItems(isAdmin: boolean): AdminNavItem[] {
  return isAdmin ? ADMIN_NAV_ITEMS : ADMIN_NAV_ITEMS.filter((item) => !item.adminOnly);
}

/** The admin items under their group captions, groups in display order, empty
 *  groups left out (spec 220). */
export function groupAdminNavItems(
  items: AdminNavItem[] = ADMIN_NAV_ITEMS,
): { id: AdminNavGroup; labelKey: string; items: AdminNavItem[] }[] {
  return ADMIN_NAV_GROUPS.map((g) => ({
    ...g,
    items: items.filter((item) => item.group === g.id),
  })).filter((g) => g.items.length > 0);
}
