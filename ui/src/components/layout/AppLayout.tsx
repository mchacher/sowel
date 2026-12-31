import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from "react-router-dom";
import { lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Sidebar } from "./Sidebar";
import { ConnectionStatus } from "./ConnectionStatus";
import { MobileSunTimes, SunTimes } from "./SunTimes";
import { useHomeTimeShown, useLinkDegraded } from "../../hooks/useTopBarState";
import { HomeTimeNote } from "./HomeTimeNote";
import { useWebSocket } from "../../store/useWebSocket";
import { useTimezone } from "../../store/useTimezone";
import { useShadowMode } from "../../store/useShadowMode";
import { ShadowBanner } from "./ShadowBanner";
import { TopBarFrame } from "./TopBarFrame";
import { TakeoverBanner } from "./TakeoverBanner";
import { useDevices } from "../../store/useDevices";
import { useZones } from "../../store/useZones";
import type { ZoneWithChildren } from "../../types";
import { useEquipments } from "../../store/useEquipments";
import { useZoneAggregation } from "../../store/useZoneAggregation";
import { useAuth } from "../../store/useAuth";
import {
  Camera,
  Home,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  CircleUser,
  User,
  Zap,
  X,
  BarChart3,
  ChevronRight,
  AlertTriangle,
  AlertOctagon,
  RefreshCw,
  Power,
  KeyRound,
  type LucideIcon,
} from "lucide-react";

// Display name → 1-2 uppercase initials for the avatar pill.
function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
import { SowelLogo } from "./SowelLogo";
import { OfflineBanner } from "./OfflineBanner";
import { PageFallback } from "./PageFallback";
import { ErrorBoundary } from "../ErrorBoundary";
import { HeaderPill } from "./HeaderPill";
import { AlarmsSheet } from "./AlarmsSheet";
import { useVisibleIssues } from "./useAggregatedIssues";
import { useUpdateAvailable } from "../../hooks/useUpdateAvailable";
import { usePluginUpdates, useUpdateWatch } from "./usePluginUpdates";
import { packageUpdates } from "../../lib/package-updates";
import { useSoliteUpdates } from "./useSoliteUpdates";
import { useServiceUpdates } from "./useServiceUpdates";
import { groupAdminNavItems, visibleAdminNavItems } from "./admin-nav-items";
import { InstallPrompt } from "./InstallPrompt";
import { MobileZoneDrawer } from "./MobileZoneDrawer";
import { UpdateOverlay } from "../system/UpdateOverlay";
import { HomeSetupWizard } from "../setup/HomeSetupWizard";
import { ROOT_ZONE_ID } from "../../lib/constants";
import { ZONE_PATH_SEPARATOR } from "../../lib/zone-path";
import { useEnergy } from "../../store/useEnergy";
import { useUiState } from "../../store/useUiState";
import { useModes } from "../../store/useModes";
import { getSettings } from "../../api";
import { useSharedAccess } from "../../store/useSharedAccess";
import {
  equipmentIdFromPath,
  isUsageEquipmentPage,
  readEquipmentOrigin,
} from "../../lib/equipment-origin";
import { phoneTabs, type PhoneTab } from "../../lib/phone-tabs";
import { isUsedCamera } from "../../lib/cameras";
import { importWithReload } from "../../lib/lazy-page";
import { afterFirstLoad, beginFirstLoad } from "../../lib/first-load";

// #1187: fetched when it is first opened, with the services texts it shows.
const UpdatesSheet = lazy(() =>
  importWithReload(() => import("./UpdatesSheet")).then((m) => ({ default: m.UpdatesSheet })),
);

/**
 * The routed page. Most pages are lazy-loaded (#1187): the layout stays while
 * one arrives, and a page that fails to load or render is caught here, so the
 * navigation stays usable and leaving the page clears the error.
 */
function PageOutlet() {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary resetKey={pathname}>
      <Suspense fallback={<PageFallback />}>
        <Outlet />
      </Suspense>
    </ErrorBoundary>
  );
}

export function AppLayout() {
  const { t } = useTranslation();
  const connect = useWebSocket((s) => s.connect);
  const disconnect = useWebSocket((s) => s.disconnect);
  const fetchDevices = useDevices((s) => s.fetchDevices);
  const fetchZones = useZones((s) => s.fetchZones);
  const fetchEquipments = useEquipments((s) => s.fetchEquipments);
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const fetchAggregation = useZoneAggregation((s) => s.fetchAggregation);
  const rootAgg = useZoneAggregation((s) => s.data[ROOT_ZONE_ID]);
  // null while the settings load: the top bar shows a placeholder, not « Maison ».
  const [homeName, setHomeName] = useState<string | null>(null);
  const { total: pluginUpdateCount } = usePluginUpdates(user?.role === "admin");
  useUpdateWatch(user?.role === "admin");
  // #1377 — the attached Solite's software and recipe updates.
  const soliteUpdates = useSoliteUpdates(user?.role === "admin");
  const serviceUpdates = useServiceUpdates(user?.role === "admin");
  const sowelUpdateAvailable = useUpdateAvailable();
  const restartRequired = useWebSocket((s) => s.restartRequired);
  const fetchTimezone = useTimezone((s) => s.fetch);
  const fetchShadowMode = useShadowMode((s) => s.fetch);
  const issues = useVisibleIssues();
  const [alarmsOpen, setAlarmsOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  // Stays mounted once opened: an update in progress outlives a closed sheet.
  const [updatesWanted, setUpdatesWanted] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Updates pill: combines Sowel core + plugin updates into a single counter.
  // Applying core/plugin updates is admin-only; hide the update pill (and its
  // sheet trigger) from standard users. pluginUpdateCount is already 0 for
  // non-admins, but the core update flag is not role-scoped, so gate here.
  const totalUpdates =
    user?.role === "admin"
      ? pluginUpdateCount + soliteUpdates + serviceUpdates + (sowelUpdateAvailable ? 1 : 0)
      : 0;
  // What shares the bar with the title below lg: the sun gives way to it on
  // phones (#1133). The home time and the link indicator count too.
  const homeTime = useHomeTimeShown().shown;
  const linkDegraded = useLinkDegraded().shown;
  const headerPills = [
    issues.length > 0,
    totalUpdates > 0,
    restartRequired,
    homeTime,
    linkDegraded,
  ].filter(Boolean).length;
  // Alarms pill: red when at least one error, amber otherwise.
  const alarmTone = issues.some((i) => i.level === "error") ? "error" : "warning";

  useEffect(() => {
    beginFirstLoad([fetchZones(), fetchEquipments(), fetchAggregation()]);
    fetchTimezone();
    fetchShadowMode();
    connect();
    // The socket's opening reads everything, devices included: read them here
    // only when it is not open by then.
    afterFirstLoad(() => {
      if (useWebSocket.getState().status !== "connected") void fetchDevices();
    });
    getSettings()
      .then((s) => setHomeName(s["home.name"] ?? ""))
      .catch(() => setHomeName(""));
    return () => disconnect();
  }, [
    fetchDevices,
    fetchZones,
    fetchEquipments,
    fetchAggregation,
    fetchTimezone,
    fetchShadowMode,
    connect,
    disconnect,
  ]);

  // Spec 181 — whether shared access is on decides the navigation entry and
  // the gate panel. Only an admin can read it; the route 404s while it is off.
  const isAdminUser = user?.role === "admin";
  useEffect(() => {
    if (isAdminUser) void useSharedAccess.getState().refresh();
    else useSharedAccess.getState().reset();
  }, [isAdminUser]);

  return (
    // The dynamic viewport, not the screen height: in the home-screen app the page
    // starts below the status bar (#1164), so a screen-tall layout pushes the bottom
    // bar off the page. Guarded by lib/viewport-height.test.ts.
    <div className="flex flex-col h-dvh overflow-hidden">
      {/* Spec 124 — full-width shadow-mode stripe above sidebar + content. */}
      <ShadowBanner />
      {/* Issue #401 — restored-data takeover stripe (red, admin confirm). */}
      <TakeoverBanner />
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Sidebar — desktop only (lg: 1024px+, unreachable on phones) */}
        <div className="hidden lg:flex">
          <Sidebar />
        </div>

        {/* Main content — positioned: the phone tab bar floats over its bottom */}
        <div className="relative flex-1 flex flex-col min-w-0">
          <TopBarFrame>
            {/* Top bar — compact on phones and tablets (below lg, spec 196 decision
              pr1-tablette: one switch point with the sidebar and bottom bar), full on desktop */}
            <header className="flex items-center h-topbar lg:h-auto lg:min-h-[49px] px-3 lg:px-6 border-b border-border-light bg-surface gap-2">
              {/* Left: mobile burger (on zone pages) + title+sub (mockup parity), desktop breadcrumb */}
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <MobileTopbarBurger />
                <div className="lg:hidden flex-1 min-w-0">
                  <MobileTopbarTitle homeName={homeName} />
                </div>
                <div className="hidden lg:flex items-center">
                  <TopbarBreadcrumb homeName={homeName} />
                </div>
              </div>

              {/* Right (spec 196, FR-6): the sun as plain text on every page (on phones it
                gives way to the pills when they crowd the bar, #1133), the home time only
                when the browser is in another time zone, the link only when degraded,
                then alerts, updates, avatar. */}
              <div className="hit-group flex items-center gap-2 flex-shrink-0">
                <div className="hidden lg:flex items-center gap-3 mr-1">
                  <HomeTimeNote />
                  <SunTimes data={rootAgg} />
                </div>
                <div className="flex lg:hidden items-center gap-2">
                  <HomeTimeNote compact />
                  <MobileSunTimes data={rootAgg} headerPills={headerPills} />
                </div>
                <ConnectionStatus />
                {issues.length > 0 && (
                  <HeaderPill
                    icon={
                      alarmTone === "error" ? (
                        <AlertOctagon size={14} strokeWidth={1.5} />
                      ) : (
                        <AlertTriangle size={14} strokeWidth={1.5} />
                      )
                    }
                    count={issues.length}
                    tone={alarmTone}
                    title={t("alarms.pill.title", { count: issues.length })}
                    onClick={() => setAlarmsOpen(true)}
                  />
                )}
                {totalUpdates > 0 && (
                  <HeaderPill
                    icon={<RefreshCw size={14} strokeWidth={1.5} />}
                    count={totalUpdates}
                    tone="info"
                    title={t("updates.pill.title", { count: totalUpdates })}
                    onClick={() => {
                      setUpdatesWanted(true);
                      setUpdatesOpen(true);
                    }}
                  />
                )}
                {/* Spec 220 — the restart is made from Administration > Property,
                    admin-only; a standard user cannot act on it. */}
                {restartRequired && user?.role === "admin" && (
                  <HeaderPill
                    icon={<Power size={14} strokeWidth={1.5} />}
                    tone="info"
                    title={t("restart.pill.title")}
                    href="/house"
                  />
                )}
                {/* User — desktop only; phones have it in the « Plus » drawer. */}
                {user && (
                  <div className="hidden lg:flex items-center gap-2 ml-1">
                    <span
                      aria-hidden="true"
                      className="w-7 h-7 rounded-full bg-primary-fill text-white flex items-center justify-center text-caption font-semibold leading-none"
                    >
                      {getInitials(user.displayName)}
                    </span>
                    <span className="text-small text-text-secondary">{user.displayName}</span>
                    <button
                      onClick={() => logout()}
                      className="p-1.5 rounded-full text-text-tertiary hover:text-text-secondary hover:bg-border-light transition-colors duration-150 cursor-pointer"
                      title={t("auth.logout")}
                      aria-label={t("auth.logout")}
                    >
                      <LogOut size={14} strokeWidth={1.5} />
                    </button>
                  </div>
                )}
              </div>
            </header>
          </TopBarFrame>

          {/* Offline banner */}
          <OfflineBanner />
          {/* Page content — below lg it scrolls under the floating tab bar and keeps
            the bar's room free under its last line (#1264). A sticky bottom bar
            (dashboard edit) stops at that padding, just above the pill. */}
          <main className="relative flex-1 overflow-y-auto bg-background pb-(--tabbar-clearance) lg:pb-0">
            <PageOutlet />
          </main>

          {/* Mobile bottom navigation */}
          <MobileNav drawerOpen={drawerOpen} setDrawerOpen={setDrawerOpen} />
          <MobileZoneDrawer />
        </div>

        {/* PWA install prompt */}
        <InstallPrompt />

        {/* Alarms sheet — opened by the header pill */}
        <AlarmsSheet open={alarmsOpen} onClose={() => setAlarmsOpen(false)} />

        {/* Updates sheet — lists Sowel core + outdated plugins with per-row actions */}
        {updatesWanted && (
          <Suspense fallback={null}>
            <UpdatesSheet open={updatesOpen} onClose={() => setUpdatesOpen(false)} />
          </Suspense>
        )}

        {/* First-login Home setup wizard — blocks the UI when home.name is empty.
          Rendered BEFORE UpdateOverlay so that an active restart (e.g. the one
          the wizard itself triggers on submit) visually replaces the wizard
          rather than letting the user see a stale form behind the overlay. */}
        <HomeSetupWizard />

        {/* Self-update overlay (shown during sowel self-update / restart) */}
        <UpdateOverlay />
      </div>
    </div>
  );
}

// Mock parity: text-small / n-400 / weight 500 for crumb, n-700 weight 600 for current.
// On /home/:zoneId shows "Home › ... › CurrentZone" (root zone Maison is treated as implicit).
// On other top-level routes shows the localized route name as the current crumb.
function TopbarBreadcrumb({ homeName }: { homeName: string | null }) {
  const { t } = useTranslation();
  const location = useLocation();
  const tree = useZones((s) => s.tree);

  const zoneMatch = location.pathname.match(/^\/home\/([^/]+)/);
  // Spec 196 — an equipment page outside Administration sits in its room:
  // « Home › Room › Equipment ».
  const usageEquipment = useUsageEquipment();
  // Spec 232 — the room history page: « Home › … › Room › History ».
  const onRoomHistory = /^\/home\/[^/]+\/history$/.test(location.pathname);
  const zonePath = zoneMatch ? buildZonePath(zoneMatch[1], tree) : [];
  const path = zoneMatch
    ? [
        ...zonePath,
        ...(onRoomHistory && zonePath.length > 0
          ? [{ id: "history", name: t("roomHistory.pageTitle") }]
          : []),
      ]
    : usageEquipment
      ? [
          ...buildZonePath(usageEquipment.zoneId, tree),
          { id: usageEquipment.id, name: usageEquipment.name },
        ]
      : null;

  const homeLabel = homeName === null ? <HomeNameSkeleton /> : homeName || t("nav.maison");

  if (path && path.length > 0) {
    // Skip root zone "Maison" from crumb — it's redundant with home name.
    const segments = path[0].id === ROOT_ZONE_ID ? path.slice(1) : path;
    if (segments.length === 0) {
      return <span className="text-small font-semibold text-[var(--n-700)]">{homeLabel}</span>;
    }
    return (
      <div className="text-small font-medium text-[var(--n-400)]">
        <span>{homeLabel}</span>
        {segments.map((s, i) => (
          <span key={s.id}>
            <span className="mx-[.35rem] opacity-35">›</span>
            {i === segments.length - 1 ? (
              <b className="font-semibold text-[var(--n-700)]">{s.name}</b>
            ) : (
              <span>{s.name}</span>
            )}
          </span>
        ))}
      </div>
    );
  }

  const routeLabel = getRouteLabel(location.pathname, t);
  if (routeLabel) {
    // « Home › Énergie › Bilan »: each part a crumb, like the zone path above.
    return (
      <div className="text-small font-medium text-[var(--n-400)]">
        <span>{homeLabel}</span>
        {routeLabel.map((part, i) => (
          <span key={i}>
            <span className="mx-[.35rem] opacity-35">›</span>
            {i === routeLabel.length - 1 ? (
              <b className="font-semibold text-[var(--n-700)]">{part}</b>
            ) : (
              <span>{part}</span>
            )}
          </span>
        ))}
      </div>
    );
  }

  return <span className="text-small font-semibold text-[var(--n-700)]">{homeLabel}</span>;
}

// Mobile topbar leading slot — burger when contextual nav is available, Sowel logo otherwise.
// Keeps the title at a consistent x position across all pages.
function MobileTopbarBurger() {
  const { t } = useTranslation();
  const location = useLocation();
  const tree = useZones((s) => s.tree);
  const openZoneDrawer = useUiState((s) => s.openZoneDrawer);
  const openEnergyNav = useUiState((s) => s.openEnergyNav);
  const openAnalyseNav = useUiState((s) => s.openAnalyseNav);

  const onZonePage = location.pathname === "/home" || location.pathname.startsWith("/home/");
  const onEnergyPage = location.pathname.startsWith("/energy");
  const onAnalysePage = location.pathname.startsWith("/analyse");

  let onClick: (() => void) | null = null;
  let label = "";
  if (onZonePage && tree.length > 0) {
    onClick = openZoneDrawer;
    label = t("zones.openTree", "Open zones");
  } else if (onEnergyPage) {
    onClick = openEnergyNav;
    label = t("nav.energy");
  } else if (onAnalysePage) {
    onClick = openAnalyseNav;
    label = t("analyse.title");
  }

  if (onClick) {
    return (
      <button
        onClick={onClick}
        className="lg:hidden w-10 h-10 -ml-2 flex items-center justify-center rounded-sm text-text-secondary hover:bg-border-light/60 transition-colors duration-150"
        aria-label={label}
      >
        <Menu size={20} strokeWidth={1.7} />
      </button>
    );
  }

  // No contextual nav → Sowel logo placeholder, taps go to /home for brand-consistent return.
  return (
    <NavLink
      to="/home"
      className="lg:hidden w-10 h-10 -ml-2 flex items-center justify-center rounded-sm hover:bg-border-light/60 transition-colors duration-150"
      aria-label="Sowel"
    >
      <SowelLogo size={24} />
    </NavLink>
  );
}

// Placeholder for the home name while the settings load: a generic « Maison »
// would flash and then change (spec 196, FR-6).
function HomeNameSkeleton() {
  return (
    <span
      aria-hidden="true"
      data-testid="home-name-skeleton"
      className="inline-block align-middle w-24 h-3.5 rounded-sm bg-border-light"
    />
  );
}

// Mobile topbar title — home name big, current context small.
// Title = home name (e.g. "Grange Neuve"), sub = zone path / mode name / route label (e.g. "RDC › Séjour", "Énergie").
// homeName is null while it loads. Exported for its test.
export function MobileTopbarTitle({ homeName }: { homeName: string | null }) {
  const { t } = useTranslation();
  const location = useLocation();
  const tree = useZones((s) => s.tree);
  const modes = useModes((s) => s.modes);

  const homeLabel = homeName === null ? <HomeNameSkeleton /> : homeName || t("nav.maison");
  let sub: string | null = null;

  const onHomeRoute = location.pathname === "/home" || location.pathname.startsWith("/home/");
  const zoneMatch = location.pathname.match(/^\/home\/([^/]+)/);
  // Spec 196 — an equipment page outside Administration is titled by its room.
  const usageEquipment = useUsageEquipment();
  if (usageEquipment) {
    const path = buildZonePath(usageEquipment.zoneId, tree);
    const segments = path.length > 0 && path[0].id === ROOT_ZONE_ID ? path.slice(1) : path;
    sub = segments.length > 0 ? segments.map((s) => s.name).join(PATH_SEPARATOR) : t("nav.maison");
  } else if (zoneMatch) {
    const path = buildZonePath(zoneMatch[1], tree);
    if (path.length > 0) {
      const segments = path[0].id === ROOT_ZONE_ID ? path.slice(1) : path;
      sub =
        segments.length > 0 ? segments.map((s) => s.name).join(PATH_SEPARATOR) : t("nav.maison");
    }
  } else if (onHomeRoute) {
    // /home without a zoneId (transient before redirect, or single-zone setup)
    sub = t("nav.maison");
  } else {
    const modeMatch = location.pathname.match(/^\/modes\/([^/]+)/);
    if (modeMatch) {
      const mode = modes.find((m) => m.id === modeMatch[1]);
      if (mode) sub = [t("nav.modes"), mode.name].join(PATH_SEPARATOR);
    } else {
      sub = getRouteLabel(location.pathname, t)?.join(PATH_SEPARATOR) ?? null;
    }
  }

  return (
    <div className="min-w-0">
      <div className="text-lead font-semibold text-text leading-[1.15] tracking-[-0.015em] truncate">
        {homeLabel}
      </div>
      {sub && (
        <div className="text-micro text-text-tertiary font-medium leading-[1.3] truncate">
          {sub}
        </div>
      )}
    </div>
  );
}

/**
 * The equipment shown by an equipment page that belongs to Maison (opened from a
 * room, the dashboard, a mode… or with no origin), or null: any other route, an
 * equipment page opened from Administration, or an equipment not loaded yet.
 */
function useUsageEquipment(): { id: string; name: string; zoneId: string } | null {
  const location = useLocation();
  const id = isUsageEquipmentPage(location.pathname, location.state)
    ? equipmentIdFromPath(location.pathname)
    : null;
  const equipment = useEquipments((s) => (id ? s.equipments.find((e) => e.id === id) : undefined));
  return equipment ? { id: equipment.id, name: equipment.name, zoneId: equipment.zoneId } : null;
}

function buildZonePath(zoneId: string, tree: ZoneWithChildren[]): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  function walk(zones: ZoneWithChildren[], trail: { id: string; name: string }[]): boolean {
    for (const z of zones) {
      const next = [...trail, { id: z.id, name: z.name }];
      if (z.id === zoneId) {
        out.push(...next);
        return true;
      }
      if (walk(z.children, next)) return true;
    }
    return false;
  }
  walk(tree, []);
  return out;
}

// The separator of a place path in the top bar: « RDC › Séjour », « Énergie › Bilan »,
// the same chevron as the desktop breadcrumb and the zone pickers (one source,
// `ZONE_PATH_SEPARATOR`). Never the middle dot, banned in Sowel text.
const PATH_SEPARATOR = ZONE_PATH_SEPARATOR;

/** The parts of a route's label, top-level first: ["Énergie", "Bilan"]. */
function getRouteLabel(pathname: string, t: (k: string) => string): string[] | null {
  if (pathname.startsWith("/dashboard")) return [t("nav.dashboard")];
  if (pathname.startsWith("/energy")) {
    const energy = t("nav.energy");
    if (pathname.startsWith("/energy/live")) return [energy, t("nav.energy.live")];
    if (pathname.startsWith("/energy/bilan")) return [energy, t("nav.energy.bilan")];
    if (pathname.startsWith("/energy/consumption")) return [energy, t("nav.energy.consumption")];
    if (pathname.startsWith("/energy/production")) return [energy, t("nav.energy.production")];
    return [energy];
  }
  if (pathname.startsWith("/cameras")) return [t("nav.cameras")];
  if (pathname.startsWith("/modes")) return [t("nav.modes")];
  if (pathname.startsWith("/analyse")) return [t("nav.analyse")];
  if (pathname.startsWith("/shared-access")) return [t("nav.sharedAccess")];
  if (pathname.startsWith("/calendar")) return [t("nav.calendar")];
  if (pathname.startsWith("/connections")) return [t("nav.connections")];
  if (pathname.startsWith("/recipes")) return [t("nav.recipes")];
  if (pathname.startsWith("/solite")) return [t("nav.annexes")];
  if (pathname.startsWith("/mqtt-publishers")) return [t("nav.mqttPublishers")];
  if (pathname.startsWith("/notification-publishers")) return [t("nav.notificationPublishers")];
  if (pathname.startsWith("/logs")) return [t("nav.logs")];
  if (pathname.startsWith("/backup")) return [t("nav.backup")];
  if (pathname.startsWith("/settings")) return [t("nav.settings")];
  if (pathname.startsWith("/house")) return [t("nav.house")];
  if (pathname.startsWith("/contract")) return [t("nav.contract")];
  if (pathname.startsWith("/solar")) return [t("nav.solar")];
  if (pathname.startsWith("/users")) return [t("nav.users")];
  if (pathname.startsWith("/version")) return [t("nav.version")];
  if (pathname.startsWith("/devices")) return [t("nav.devices")];
  if (pathname.startsWith("/equipments")) return [t("nav.equipments")];
  if (pathname.startsWith("/zones")) return [t("nav.zones")];
  return null;
}

const PHONE_TABS: Record<PhoneTab, { to: string; labelKey: string; icon: LucideIcon }> = {
  dashboard: { to: "/dashboard", labelKey: "nav.dashboard", icon: LayoutDashboard },
  home: { to: "/home", labelKey: "nav.maison", icon: Home },
  energy: { to: "/energy", labelKey: "nav.energy", icon: Zap },
  cameras: { to: "/cameras", labelKey: "nav.cameras", icon: Camera },
  modes: { to: "/modes", labelKey: "nav.modes", icon: Layers },
};

/** The tabs this house has: Energy and Cameras come with what they show. */
function usePhoneTabs(): PhoneTab[] {
  const energy = useEnergy((s) => s.available === true);
  const cameras = useEquipments((s) => s.equipments.some(isUsedCamera));
  return phoneTabs({ energy, cameras });
}

function MobileNav({
  drawerOpen,
  setDrawerOpen,
}: {
  drawerOpen: boolean;
  setDrawerOpen: (v: boolean) => void;
}) {
  const { t } = useTranslation();
  const tabs = usePhoneTabs();
  const location = useLocation();
  // A camera opened from the Cameras tab keeps it selected.
  const cameraPage =
    equipmentIdFromPath(location.pathname) !== null &&
    readEquipmentOrigin(location.state)?.to === "/cameras";

  return (
    <>
      {/* A floating pill (#1264, amends spec 208 FR7), the iOS 26 tab bar shape:
          16 px from the sides, --tabbar-offset above the bottom edge, 56 px high,
          translucent and blurred so the page shows through as it scrolls under.
          The selected tab is a grey pill around its icon and label. A floating
          layer: border and shadow-lg, like the menus and sheets. z-30, as the top
          bar: page menus (z-40) and drawer backdrops draw over it. */}
      <nav
        aria-label={t("nav.main")}
        className="lg:hidden absolute inset-x-4 bottom-(--tabbar-offset) z-30 flex h-(--tabbar-height) p-1.25 rounded-full border border-border-light bg-(--tabbar-glass) backdrop-blur-xl backdrop-saturate-150 shadow-lg"
      >
        {tabs.map((tab) => {
          const { to, labelKey, icon } = PHONE_TABS[tab];
          return (
            <MobileNavLink
              key={tab}
              to={to}
              label={t(labelKey)}
              icon={icon}
              selected={tab === "cameras" && cameraPage}
            />
          );
        })}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className={`${TAB_CLASS} text-text-secondary font-medium`}
        >
          <MobileNavIcon icon={Menu} active={false} />
          <span className="text-micro leading-3">{t("nav.more", "Plus")}</span>
        </button>
      </nav>

      {/* Drawer overlay */}
      {drawerOpen && <MobileDrawer onClose={() => setDrawerOpen(false)} />}
    </>
  );
}

function MobileDrawer({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const tabs = usePhoneTabs();
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const isAdmin = user?.role === "admin";
  const logout = useAuth((s) => s.logout);
  const pluginUpdates = usePluginUpdates(isAdmin ?? false);
  // #1377 — the attached Solite's software and recipe updates.
  const soliteUpdates = useSoliteUpdates(isAdmin ?? false);
  const serviceUpdates = useServiceUpdates(isAdmin ?? false);
  // AppLayout already runs useUpdateAvailable(); read its result rather than
  // asking the server again each time the drawer opens.
  const sowelUpdateAvailable = useWebSocket((s) => s.updateAvailable !== null);
  const sharedAccessEnabled = useSharedAccess((s) => s.enabled === true);

  const go = (to: string) => {
    navigate(to);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      {/* Drawer panel — slides up from bottom */}
      <div className="absolute bottom-0 left-0 right-0 bg-surface rounded-t-lg max-h-[85vh] overflow-y-auto animate-slide-up">
        {/* Handle bar */}
        <div className="flex justify-center pt-3 pb-1">
          <div className="w-10 h-1 rounded-full bg-border" />
        </div>
        {/* Close button */}
        <div className="flex items-center justify-between px-4 pb-2">
          <span className="text-lead font-semibold text-text">{t("nav.more", "Plus")}</span>
          <button
            onClick={onClose}
            className="p-1.5 rounded-sm text-text-tertiary hover:bg-border-light"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <div className="px-3 pb-4 space-y-1">
          {/* Modes, when the bar has no room for it (spec 248) */}
          {!tabs.includes("modes") && (
            <DrawerLink
              icon={<Layers size={18} strokeWidth={1.5} />}
              label={t("nav.modes")}
              onClick={() => go("/modes")}
            />
          )}

          {/* My account (spec 220) */}
          <DrawerLink
            icon={<CircleUser size={18} strokeWidth={1.5} />}
            label={t("nav.settings")}
            onClick={() => go("/settings")}
          />

          {/* Analyse */}
          <DrawerLink
            icon={<BarChart3 size={18} strokeWidth={1.5} />}
            label={t("nav.analyse")}
            onClick={() => go("/analyse")}
          />

          {/* Shared access (spec 181) — admin-only, and only while it is on */}
          {isAdmin && sharedAccessEnabled && (
            <DrawerLink
              icon={<KeyRound size={18} strokeWidth={1.5} />}
              label={t("nav.sharedAccess")}
              onClick={() => go("/shared-access")}
            />
          )}

          {/* Consultation pages — visible to non-admins here since the
              Administration section below is hidden for them */}
          {!isAdmin &&
            visibleAdminNavItems(false).map((item) => {
              const Icon = item.icon;
              return (
                <DrawerLink
                  key={item.to}
                  icon={<Icon size={18} strokeWidth={1.5} />}
                  label={t(item.labelKey)}
                  onClick={() => go(item.to)}
                />
              );
            })}

          {/* Admin section — same items as the desktop sidebar */}
          {isAdmin && (
            <>
              <div className="pt-3 pb-1 px-2 flex items-center gap-1.5">
                <span className="text-caption font-semibold text-text-secondary">
                  {t("nav.administration")}
                </span>
                {(sowelUpdateAvailable || pluginUpdates.total > 0) && (
                  <span className="w-2 h-2 bg-error rounded-full" />
                )}
              </div>
              {groupAdminNavItems().map((group) => (
                <div key={group.id}>
                  <div className="pt-2 pb-0.5 px-2">
                    <span className="text-micro font-semibold text-text-tertiary">
                      {t(group.labelKey)}
                    </span>
                  </div>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const badge = packageUpdates(item.to, pluginUpdates);
                    const showDot =
                      (item.to === "/version" && sowelUpdateAvailable) ||
                      (item.to === "/solite" && soliteUpdates > 0) ||
                      (item.to === "/connections" && serviceUpdates > 0);
                    return (
                      <DrawerLink
                        key={item.to}
                        icon={<Icon size={18} strokeWidth={1.5} />}
                        label={t(item.labelKey)}
                        badge={
                          badge > 0 ? (
                            <span className="text-micro font-medium text-error bg-error/10 px-1.5 py-0.5 rounded-full">
                              {badge}
                            </span>
                          ) : showDot ? (
                            <span className="block w-2 h-2 bg-error rounded-full" />
                          ) : undefined
                        }
                        onClick={() => go(item.to)}
                      />
                    );
                  })}
                </div>
              ))}
            </>
          )}

          {/* User / Logout */}
          {user && (
            <>
              <div className="pt-3 mt-2 border-t border-border-light flex items-center justify-between px-2">
                <div className="flex items-center gap-2 text-text-secondary">
                  <User size={16} strokeWidth={1.5} />
                  <span className="text-small font-medium">{user.displayName}</span>
                  {user.role === "admin" && (
                    <span className="text-micro bg-primary/10 text-primary px-1.5 py-0.5 rounded-sm font-medium">
                      {t("auth.admin")}
                    </span>
                  )}
                </div>
                <button
                  onClick={() => {
                    logout();
                    onClose();
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-text-tertiary hover:bg-border-light text-caption"
                >
                  <LogOut size={14} strokeWidth={1.5} />
                  {t("auth.logout")}
                </button>
              </div>
            </>
          )}
        </div>

        {/* Safe area spacer */}
        <div
          className="bg-surface flex-shrink-0"
          style={{ height: "env(safe-area-inset-bottom, 0px)" }}
        />
      </div>
    </div>
  );
}

function DrawerLink({
  icon,
  label,
  badge,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  badge?: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-3 w-full px-3 py-2.5 rounded-md text-text hover:bg-border-light transition-colors duration-150 text-left"
    >
      <span className="text-text-secondary">{icon}</span>
      <span className="text-body font-medium flex-1">{label}</span>
      {badge}
      <ChevronRight size={14} strokeWidth={1.5} className="text-text-tertiary" />
    </button>
  );
}

/**
 * One tab of the floating bar: an equal share of the pill, its full height.
 * The selected tab reads at a glance (spec 208 FR7, amended by #1264): a grey
 * pill around its icon and label, a heavier stroke, a semibold label in the
 * primary ink; the other tabs are secondary text.
 */
const TAB_BASE =
  "min-w-0 flex flex-col items-center justify-center gap-px px-0.5 rounded-full text-micro transition-[flex-grow] duration-200 motion-reduce:transition-none";
const TAB_CLASS = `flex-1 ${TAB_BASE}`;
// The selected tab takes 40 % more of the bar (the others lose about 5 px each, eased by the
// transition): the curve of its 44 px bubble needs about 9 px on each side of the label and an
// equal share left it 6; measured on the glyph, 40 % keeps it inside from 320 to 430 px (#1294).
const TAB_SELECTED_CLASS = `flex-[1.4] ${TAB_BASE}`;

function MobileNavLink({
  to,
  label,
  icon,
  selected = false,
}: {
  to: string;
  label: string;
  icon: LucideIcon;
  /** The page shown belongs to this tab though its route does not say so. */
  selected?: boolean;
}) {
  const matches = useMatch({ path: to, end: false }) !== null;
  const isActive = matches || selected;
  return (
    <Link
      to={to}
      aria-current={isActive ? "page" : undefined}
      className={
        isActive
          ? `${TAB_SELECTED_CLASS} bg-text/8 text-primary font-semibold`
          : `${TAB_CLASS} text-text-secondary font-medium`
      }
    >
      <MobileNavIcon icon={icon} active={isActive} />
      <span className="text-micro leading-3">{label}</span>
    </Link>
  );
}

function MobileNavIcon({ icon: Icon, active }: { icon: LucideIcon; active: boolean }) {
  return (
    <span aria-hidden="true" className="flex items-center justify-center w-7 h-5.5">
      <Icon size={22} strokeWidth={active ? 2 : 1.5} />
    </span>
  );
}
