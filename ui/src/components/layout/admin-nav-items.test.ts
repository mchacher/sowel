import { describe, it, expect, vi } from "vitest";

// The backend CI job runs the root vitest suite without installing ui/
// dependencies, so lucide-react is not resolvable there. Mock it: this test
// only needs the icon fields to be defined, not real components. The mock
// must be a plain object (a catch-all Proxy answers `.then` and hangs
// vitest's await on the factory).
vi.mock("lucide-react", () => {
  const icon = () => null;
  return {
    House: icon,
    Map: icon,
    Box: icon,
    Radio: icon,
    Calendar: icon,
    ChefHat: icon,
    ReceiptText: icon,
    Sun: icon,
    Plug: icon,
    Router: icon,
    Package: icon,
    Send: icon,
    Server: icon,
    Bell: icon,
    Users: icon,
    CircleArrowUp: icon,
    DatabaseBackup: icon,
    ScrollText: icon,
  };
});

import {
  ADMIN_NAV_ITEMS,
  ADMIN_NAV_GROUPS,
  groupAdminNavItems,
  visibleAdminNavItems,
} from "./admin-nav-items";

// Regression for issue #373: the mobile drawer used to hand-write a subset of
// the admin navigation and drifted from the desktop sidebar. Both now render
// ADMIN_NAV_ITEMS; these tests pin the contract of that shared list.
describe("admin-nav-items", () => {
  it("lists every admin page in display order (spec 220)", () => {
    expect(ADMIN_NAV_ITEMS.map((i) => i.to)).toEqual([
      "/house",
      "/zones",
      "/equipments",
      "/devices",
      "/calendar",
      "/recipes",
      "/contract",
      "/solar",
      "/integrations",
      "/plugins",
      "/services",
      "/solite",
      "/mqtt-publishers",
      "/notification-publishers",
      "/users",
      "/version",
      "/backup",
      "/logs",
    ]);
  });

  it("has unique routes and nav.* label keys", () => {
    const routes = ADMIN_NAV_ITEMS.map((i) => i.to);
    expect(new Set(routes).size).toBe(routes.length);
    for (const item of ADMIN_NAV_ITEMS) {
      expect(item.labelKey).toMatch(/^nav\./);
      expect(item.icon).toBeTruthy();
    }
  });

  it("marks exactly the consultation pages (equipments, zones) as visible to non-admins", () => {
    // Must match the AdminRoute gating in App.tsx: /equipments and /zones are
    // open to all roles, everything else redirects non-admins to the dashboard.
    const openRoutes = ADMIN_NAV_ITEMS.filter((i) => !i.adminOnly).map((i) => i.to);
    expect(openRoutes).toEqual(["/zones", "/equipments"]);
  });

  it("returns the full list for admins and only open pages otherwise", () => {
    expect(visibleAdminNavItems(true)).toEqual(ADMIN_NAV_ITEMS);
    expect(visibleAdminNavItems(false).map((i) => i.to)).toEqual(["/zones", "/equipments"]);
  });
});

describe("groupAdminNavItems (spec 220)", () => {
  it("puts the items under the four groups, in order, each item once", () => {
    const groups = groupAdminNavItems();
    expect(groups.map((g) => g.id)).toEqual(["property", "energy", "connections", "system"]);
    expect(groups.map((g) => g.items.map((i) => i.to))).toEqual([
      ["/house", "/zones", "/equipments", "/devices", "/calendar", "/recipes"],
      ["/contract", "/solar"],
      [
        "/integrations",
        "/plugins",
        "/services",
        "/solite",
        "/mqtt-publishers",
        "/notification-publishers",
      ],
      ["/users", "/version", "/backup", "/logs"],
    ]);
    expect(groups.flatMap((g) => g.items)).toEqual(ADMIN_NAV_ITEMS);
  });

  it("keeps the list order, so a group never interleaves with another", () => {
    const order = ADMIN_NAV_GROUPS.map((g) => g.id);
    const indexes = ADMIN_NAV_ITEMS.map((i) => order.indexOf(i.group));
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
  });

  it("leaves out a group with no visible item", () => {
    expect(groupAdminNavItems(visibleAdminNavItems(false)).map((g) => g.id)).toEqual(["property"]);
  });
});
