import { useLocation } from "react-router-dom";
import {
  Camera,
  CircleUser,
  Shield,
  Home,
  ChevronLeft,
  ChevronRight,
  Layers,
  BarChart3,
  LayoutDashboard,
  Zap,
  PlugZap,
  Sun,
  Activity,
  Wallet,
  KeyRound,
} from "lucide-react";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { SidebarZoneTree } from "./SidebarZoneTree";
import { SidebarModeList } from "./SidebarModeList";
import { SidebarChartList } from "./SidebarChartList";
import { SidebarItem } from "./SidebarItem";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { SidebarSeparator } from "./SidebarSeparator";
import { SowelLogo } from "./SowelLogo";
import { useAuth } from "../../store/useAuth";
import { useUpdateAvailable } from "../../hooks/useUpdateAvailable";
import { energyMetersKey, useEnergy } from "../../store/useEnergy";
import { usePluginUpdates } from "./usePluginUpdates";
import { packageUpdates } from "../../lib/package-updates";
import { useSoliteUpdates } from "./useSoliteUpdates";
import { useServiceUpdates } from "./useServiceUpdates";
import { ADMIN_NAV_ITEMS, groupAdminNavItems } from "./admin-nav-items";
import { getSectionForPath, isAnalyseSubRoute, type SidebarSection } from "./sidebar-section";
import { equipmentIdFromPath, isUsageEquipmentPage } from "../../lib/equipment-origin";
import { useEquipments } from "../../store/useEquipments";
import { isUsedCamera } from "../../lib/cameras";
import { useSharedAccess } from "../../store/useSharedAccess";

const ADMIN_ROUTES = ADMIN_NAV_ITEMS.map((item) => item.to);

const ICON_SIZE = 16;

export function Sidebar() {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  const location = useLocation();
  const user = useAuth((s) => s.user);
  const isAdmin = user?.role === "admin";
  const updateAvailable = useUpdateAvailable();
  const energyAvailable = useEnergy((s) => s.available);
  const hasProduction = useEnergy((s) => s.hasProduction);
  const hasCameras = useEquipments((s) => s.equipments.some(isUsedCamera));
  const checkEnergyAvailability = useEnergy((s) => s.checkAvailability);
  const energyMeters = useEquipments((s) => energyMetersKey(s.equipments));
  const pluginUpdates = usePluginUpdates(isAdmin ?? false);
  // #1377 — the attached Solite's software and recipe updates.
  const soliteUpdates = useSoliteUpdates(isAdmin ?? false);
  const serviceUpdates = useServiceUpdates(isAdmin ?? false);
  const sharedAccessEnabled = useSharedAccess((s) => s.enabled === true);

  // Auto-collapse: only one section expanded at a time
  const [expandedSection, setExpandedSection] = useState<SidebarSection | null>(() =>
    getSectionForPath(location.pathname, location.state),
  );

  // Auto-update expanded section when route changes (React recommended pattern)
  const [prevPath, setPrevPath] = useState(location.pathname);
  if (prevPath !== location.pathname) {
    setPrevPath(location.pathname);
    setExpandedSection(getSectionForPath(location.pathname, location.state));
  }

  const toggleSection = (section: SidebarSection) => {
    setExpandedSection((prev) => (prev === section ? null : section));
  };

  // On mount, then whenever a meter comes or goes (#1685). The phone bar reads
  // the same store, and this sidebar is mounted there too, only hidden.
  useEffect(() => {
    checkEnergyAvailability();
  }, [checkEnergyAvailability, energyMeters]);

  // Spec 196 — an equipment page opened from Maison, the dashboard, a mode…
  // belongs to Maison, its room highlighted in the tree.
  const usageEquipmentPage = isUsageEquipmentPage(location.pathname, location.state);
  const equipmentRoomId = useEquipments((s) => {
    const eqId = usageEquipmentPage ? equipmentIdFromPath(location.pathname) : null;
    return eqId ? s.equipments.find((e) => e.id === eqId)?.zoneId : undefined;
  });
  const adminActive =
    !usageEquipmentPage && ADMIN_ROUTES.some((r) => location.pathname.startsWith(r));
  const energyActive = location.pathname.startsWith("/energy");
  const modesSubActive =
    !collapsed && expandedSection === "modes" && location.pathname.startsWith("/modes/");
  const analyseSubActive =
    !collapsed && expandedSection === "analyse" && isAnalyseSubRoute(location.pathname);
  const energySubActive = !collapsed && expandedSection === "energy" && energyActive;
  const adminOpen = isAdmin && !collapsed && expandedSection === "admin";
  const adminSubActive = adminOpen && adminActive;
  // Spec 220 — the update dot sits on Administration, where both updates are
  // made (Version, Plugins); the section is admin-only, so is the dot.
  const adminIcon = (
    <span className="relative">
      <Shield size={ICON_SIZE} strokeWidth={1.5} />
      {(updateAvailable || pluginUpdates.total > 0 || soliteUpdates > 0 || serviceUpdates > 0) && (
        <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-primary rounded-full" />
      )}
    </span>
  );

  return (
    <aside
      className={`
        flex flex-col h-full bg-surface border-r border-border
        transition-all duration-200 ease-out
        ${collapsed ? "w-[68px]" : "w-[260px]"}
      `}
    >
      {/* Logo area — height aligned with topbar (mock: 49px) */}
      <div className="flex items-center h-[49px] px-4 border-b border-border-light">
        <div className="flex items-center min-w-0">
          <SowelLogo size={40} className="flex-shrink-0" />
          {!collapsed && (
            <span
              className="text-title text-primary ml-2.5 mt-1"
              style={{ fontFamily: "Nunito, sans-serif", fontWeight: 700 }}
            >
              sowel
            </span>
          )}
        </div>
      </div>

      {/* Folded, Administration stays in view at the bottom and the sections above scroll
          alone. Unfolded, it is taller than a short screen: everything scrolls together,
          or its last entries would be cut with no way to reach them. */}
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        {/* Navigation sections */}
        <div className={`flex-1 py-3 px-2 ${adminOpen ? "" : "min-h-0 overflow-y-auto"}`}>
          {/* Dashboard */}
          <SidebarSectionHeader
            to="/dashboard"
            label={t("nav.dashboard")}
            icon={<LayoutDashboard size={ICON_SIZE} strokeWidth={1.5} />}
            collapsed={collapsed}
            title={collapsed ? t("nav.dashboard") : undefined}
          />

          <SidebarSeparator />

          {/* Maison — when expanded and not collapsed, render the zone tree instead */}
          {expandedSection === "maison" && !collapsed ? (
            <SidebarZoneTree collapsed={collapsed} activeZoneId={equipmentRoomId} />
          ) : (
            <SidebarSectionHeader
              to="/home"
              label={t("nav.maison")}
              icon={<Home size={ICON_SIZE} strokeWidth={1.5} />}
              collapsed={collapsed}
              expanded={collapsed ? undefined : false}
              title={collapsed ? t("nav.maison") : undefined}
              active={usageEquipmentPage || undefined}
              onClick={(e) => {
                if (location.pathname.startsWith("/home")) {
                  e.preventDefault();
                  setExpandedSection("maison");
                }
              }}
            />
          )}

          {/* Caméras (spec 248) — visible only when the house has some */}
          {hasCameras && (
            <>
              <SidebarSeparator />
              <SidebarSectionHeader
                to="/cameras"
                label={t("nav.cameras")}
                icon={<Camera size={ICON_SIZE} strokeWidth={1.5} />}
                collapsed={collapsed}
                title={collapsed ? t("nav.cameras") : undefined}
              />
            </>
          )}

          <SidebarSeparator />

          {/* Modes */}
          <SidebarSectionHeader
            to="/modes"
            label={t("nav.modes")}
            icon={<Layers size={ICON_SIZE} strokeWidth={1.5} />}
            collapsed={collapsed}
            end
            subActive={modesSubActive}
            expanded={collapsed ? undefined : expandedSection === "modes"}
            title={collapsed ? t("nav.modes") : undefined}
            onClick={(e) => {
              if (location.pathname.startsWith("/modes")) {
                e.preventDefault();
                toggleSection("modes");
              }
            }}
          />
          {expandedSection === "modes" && !collapsed && <SidebarModeList collapsed={collapsed} />}

          <SidebarSeparator />

          {/* Analyse */}
          <SidebarSectionHeader
            to="/analyse"
            label={t("nav.analyse")}
            icon={<BarChart3 size={ICON_SIZE} strokeWidth={1.5} />}
            collapsed={collapsed}
            end
            subActive={analyseSubActive}
            expanded={collapsed ? undefined : expandedSection === "analyse"}
            title={collapsed ? t("nav.analyse") : undefined}
            onClick={(e) => {
              // Suppress navigation only when we are already on the bare
              // /analyse workspace (no saved-chart sub-route). On a saved-chart
              // route, the click must navigate back to /analyse so the user can
              // create a new chart — otherwise the workspace is unreachable.
              if (location.pathname === "/analyse") {
                e.preventDefault();
                toggleSection("analyse");
              }
            }}
          />
          {expandedSection === "analyse" && !collapsed && (
            <SidebarChartList collapsed={collapsed} />
          )}

          {/* Accès partagés (spec 181) — used day to day, so in the main
            navigation right after Analyse; admin-only, and only while on */}
          {isAdmin && sharedAccessEnabled && (
            <>
              <SidebarSeparator />
              <SidebarSectionHeader
                to="/shared-access"
                label={t("nav.sharedAccess")}
                icon={<KeyRound size={ICON_SIZE} strokeWidth={1.5} />}
                collapsed={collapsed}
                title={collapsed ? t("nav.sharedAccess") : undefined}
              />
            </>
          )}

          {/* Énergie — visible only when energy data available */}
          {energyAvailable && (
            <>
              <SidebarSeparator />
              <SidebarSectionHeader
                to="/energy/live"
                label={t("nav.energy")}
                icon={<Zap size={ICON_SIZE} strokeWidth={1.5} />}
                collapsed={collapsed}
                active={energyActive}
                subActive={energySubActive}
                expanded={collapsed ? undefined : expandedSection === "energy"}
                title={collapsed ? t("nav.energy") : undefined}
                onClick={(e) => {
                  if (location.pathname.startsWith("/energy")) {
                    e.preventDefault();
                    toggleSection("energy");
                  }
                }}
              />
              {expandedSection === "energy" && !collapsed && (
                <div className="space-y-0.5 pl-2 mt-1">
                  <SidebarItem
                    to="/energy/live"
                    label={t("nav.energy.live")}
                    icon={<Activity size={14} strokeWidth={1.5} />}
                  />
                  <SidebarItem
                    to="/energy/bilan"
                    label={t("nav.energy.bilan")}
                    icon={<Wallet size={14} strokeWidth={1.5} />}
                  />
                  <SidebarItem
                    to="/energy/consumption"
                    label={t("nav.energy.consumption")}
                    icon={<PlugZap size={14} strokeWidth={1.5} />}
                  />
                  {hasProduction && (
                    <SidebarItem
                      to="/energy/production"
                      label={t("nav.energy.production")}
                      icon={<Sun size={14} strokeWidth={1.5} />}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Administration section — admin only */}
        {isAdmin && (
          <div className="border-t border-border-light py-2 px-2">
            {collapsed ? (
              <SidebarSectionHeader
                to="/house"
                label={t("nav.administration")}
                icon={adminIcon}
                collapsed
                active={adminActive}
                title={t("nav.administration")}
              />
            ) : (
              <>
                <SidebarSectionHeader
                  label={t("nav.administration")}
                  icon={adminIcon}
                  active={adminActive}
                  subActive={adminSubActive}
                  expanded={expandedSection === "admin"}
                  onClick={() => toggleSection("admin")}
                />
                {expandedSection === "admin" && (
                  <nav className="space-y-0.5 pl-2 mt-1">
                    {groupAdminNavItems().map((group) => (
                      <div key={group.id}>
                        {/* Spec 220 — a small caption per group keeps fifteen
                          entries readable. */}
                        <div className="px-3 pt-2 pb-0.5 text-micro font-semibold text-text-tertiary">
                          {t(group.labelKey)}
                        </div>
                        {group.items.map((item) => {
                          const badge = packageUpdates(item.to, pluginUpdates, serviceUpdates);
                          const showDot =
                            (item.to === "/version" && updateAvailable) ||
                            (item.to === "/solite" && soliteUpdates > 0);
                          const Icon = item.icon;
                          return (
                            <SidebarItem
                              key={item.to}
                              to={item.to}
                              label={t(item.labelKey)}
                              icon={
                                <span className="relative">
                                  <Icon size={ICON_SIZE} strokeWidth={1.5} />
                                  {showDot && (
                                    <span className="absolute -top-1 -right-1 w-2 h-2 bg-primary rounded-full" />
                                  )}
                                </span>
                              }
                              badge={
                                badge > 0 ? (
                                  <span className="text-micro font-medium text-primary bg-primary/10 px-1.5 py-0.5 rounded-full">
                                    {badge}
                                  </span>
                                ) : undefined
                              }
                            />
                          );
                        })}
                      </div>
                    ))}
                  </nav>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Mon compte — all users (spec 220) */}
      <div className="border-t border-border-light py-2 px-2">
        <SidebarSectionHeader
          to="/settings"
          label={t("nav.settings")}
          icon={<CircleUser size={ICON_SIZE} strokeWidth={1.5} />}
          collapsed={collapsed}
          title={collapsed ? t("nav.settings") : undefined}
        />
      </div>

      {/* Collapse toggle */}
      <div className="border-t border-border-light p-2">
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="flex items-center justify-center w-full py-2 rounded-sm text-text-tertiary hover:text-text-secondary hover:bg-background transition-colors duration-150 ease-out cursor-pointer"
        >
          {collapsed ? (
            <ChevronRight size={16} strokeWidth={1.5} />
          ) : (
            <ChevronLeft size={16} strokeWidth={1.5} />
          )}
        </button>
      </div>
    </aside>
  );
}
