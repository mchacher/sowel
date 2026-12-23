import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  Package,
  Loader2,
  Download,
  ChevronRight,
  ArrowUpCircle,
  RefreshCw,
  Users,
} from "lucide-react";
import { refreshPluginUpdateCount } from "../components/layout/usePluginUpdates";
import { PluginDetailSheet } from "../components/plugins/PluginDetailSheet";
import { UpdateAllBanner } from "../components/plugins/UpdateAllBanner";
import { PersonalBadge } from "../components/plugins/PersonalConfirm";
import { PersonalSourcesSection } from "../components/plugins/PersonalSources";
import { NoSearchResults, PackageSearch } from "../components/plugins/PackageSearch";
import { usePackageInstall } from "../components/plugins/usePackageInstall";
import { usePackageUpdate } from "../components/plugins/usePackageUpdate";
import { PluginIcon } from "../components/plugins/PluginIcon";
import { PluginNeedsHint } from "../components/services/PluginNeeds";
import {
  getPlugins,
  getPluginStore,
  refreshPluginStore,
  uninstallPlugin,
  enablePlugin,
  disablePlugin,
  getPluginSources,
} from "../api";
import type {
  PluginInfo,
  PluginManifest,
  PluginSource,
  IntegrationStatus,
  PackageTier,
} from "../types";
import {
  matchesQuery,
  localizedName as getLocalizedName,
  localizedDescription as getLocalizedDescription,
} from "../lib/plugin-categories";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";

type Tab = "installed" | "store";

/** Recipes have their own page (spec 242); a package without a type is an integration. */
const isIntegration = (manifest: PluginManifest) => (manifest.type ?? "integration") !== "recipe";

export function PluginsPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language?.split("-")[0] ?? "en";
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [store, setStore] = useState<PluginManifest[]>([]);
  const [sources, setSources] = useState<PluginSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("installed");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    try {
      const [installedData, storeData, sourcesData] = await Promise.all([
        getPlugins(),
        getPluginStore(),
        getPluginSources(),
      ]);
      setPlugins(installedData.filter((p) => isIntegration(p.manifest)));
      setStore(storeData.filter(isIntegration));
      setSources(sourcesData);
      refreshPluginUpdateCount();
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refreshPluginStore();
      await load();
    } catch {
      // ignore
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  if (loading) {
    return (
      <div className="px-4 sm:px-6 flex items-center justify-center py-20">
        <Loader2 size={20} className="animate-spin text-text-tertiary" />
      </div>
    );
  }

  const installedIds = new Set(plugins.map((p) => p.manifest.id));

  // Search filter (spec 137) — localized name + description + tags
  const searching = query.trim().length > 0;
  const searchedPlugins = plugins.filter((p) => matchesQuery(p.manifest, lang, query));
  const searchedStore = store.filter((m) => matchesQuery(m, lang, query));

  return (
    <div className="p-4 sm:p-6">
      {/* One column for the whole page: the header used to stretch to the page
          edge while the content stopped at 720px, leaving the refresh button
          floating on its own on wide screens (#749). */}
      <div className="max-w-[720px]">
        {/* Header */}
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <h1 className={TOP_LEVEL_H1}>{t("plugins.title")}</h1>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 self-start shrink-0 px-3 py-1.5 text-caption font-medium text-text-secondary border border-border rounded-sm hover:bg-border-light hover:text-text transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed"
            title={t("plugins.refreshRegistryTitle")}
          >
            {refreshing ? (
              <Loader2 size={14} className="animate-spin" strokeWidth={1.5} />
            ) : (
              <RefreshCw size={14} strokeWidth={1.5} />
            )}
            {t("plugins.refreshRegistry")}
          </button>
        </div>

        {/* Tabs: Installed / Store */}
        <div className="flex gap-1 mb-4">
          <TabButton
            active={activeTab === "installed"}
            onClick={() => setActiveTab("installed")}
            label={t("plugins.installed")}
            count={plugins.length}
          />
          <TabButton
            active={activeTab === "store"}
            onClick={() => setActiveTab("store")}
            label={t("plugins.store")}
            count={store.length}
          />
        </div>

        <PackageSearch
          value={query}
          onChange={setQuery}
          placeholder={t("plugins.search.placeholder")}
          className="mb-4"
        />

        {/* Pending updates across every installed integration (#749). */}
        {activeTab === "installed" && (
          <UpdateAllBanner plugins={plugins} lang={lang} onRefresh={load} />
        )}

        {/* Content */}
        {activeTab === "installed" ? (
          <InstalledTab
            plugins={searchedPlugins}
            searching={searching}
            query={query}
            lang={lang}
            onRefresh={load}
          />
        ) : (
          <StoreTab
            store={searchedStore}
            searching={searching}
            query={query}
            installedIds={installedIds}
            sources={sources}
            lang={lang}
            onRefresh={load}
          />
        )}
      </div>
    </div>
  );
}

// ── No Results (spec 137) ────────────────────────────────────

function NoResults({ query }: { query: string }) {
  const { t } = useTranslation();
  return (
    <NoSearchResults text={t("plugins.search.noResults", { query: query.trim() })}>
      <Link to="/recipes" className="text-small text-primary hover:underline">
        {t("plugins.search.seeRecipes")}
      </Link>
    </NoSearchResults>
  );
}

// ── Tab Button ───────────────────────────────────────────────

function TabButton({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button
      onClick={onClick}
      className={`
        px-4 py-2 text-small font-medium rounded-sm transition-colors cursor-pointer
        ${
          active
            ? "bg-primary-fill text-white"
            : "border border-border bg-surface text-text-secondary hover:bg-border-light hover:text-text"
        }
      `}
    >
      {label}
      <span className={`ml-1.5 text-micro ${active ? "text-white/70" : "text-text-tertiary"}`}>
        {count}
      </span>
    </button>
  );
}

// ── Installed Tab ────────────────────────────────────────────

function InstalledTab({
  plugins,
  searching,
  query,
  lang,
  onRefresh,
}: {
  plugins: PluginInfo[];
  searching: boolean;
  query: string;
  lang: string;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();

  if (plugins.length === 0) {
    if (searching) return <NoResults query={query} />;
    return (
      <div className="text-center py-16 text-text-tertiary text-body">
        <Package size={40} strokeWidth={1} className="mx-auto mb-3 text-text-tertiary/50" />
        {t("plugins.noPlugins")}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {plugins.map((plugin) => (
        <PluginRow key={plugin.manifest.id} plugin={plugin} lang={lang} onRefresh={onRefresh} />
      ))}
    </div>
  );
}

// ── Plugin Row (installed) ───────────────────────────────────

function PluginRow({
  plugin,
  lang,
  onRefresh,
}: {
  plugin: PluginInfo;
  lang: string;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  /** Last server refusal on this row — rendered under it, see below. */
  const [actionError, setActionError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const hasUpdate = !!plugin.latestVersion;
  const isPersonal = plugin.source === "personal";

  const updater = usePackageUpdate(plugin.manifest.id, {
    onUpdated: onRefresh,
    onError: setActionError,
  });
  const busyAction = updater.updating ? "update" : actionLoading;

  // Both the inline desktop shortcuts and the detail sheet drive these, so the
  // event is optional (#749).
  const handleUpdate = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setConfirmUninstall(false);
    setActionError(null);
    void updater.update();
  };

  const handleToggle = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    const action = plugin.enabled ? "disable" : "enable";
    setActionLoading(action);
    setConfirmUninstall(false);
    setActionError(null);
    try {
      if (plugin.enabled) {
        await disablePlugin(plugin.manifest.id);
      } else {
        await enablePlugin(plugin.manifest.id);
      }
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t("plugins.actionFailed"));
    } finally {
      setActionLoading(null);
    }
  };

  const handleUninstall = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!confirmUninstall) {
      setConfirmUninstall(true);
      return;
    }
    setActionLoading("uninstall");
    setActionError(null);
    try {
      await uninstallPlugin(plugin.manifest.id);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t("plugins.actionFailed"));
    } finally {
      setActionLoading(null);
      setConfirmUninstall(false);
    }
  };

  const name = getLocalizedName(plugin.manifest, lang);

  const closeSheet = () => {
    setSheetOpen(false);
    setConfirmUninstall(false);
  };

  return (
    <div className={`card flex flex-wrap items-center ${plugin.enabled ? "" : "opacity-70"}`}>
      {/* Identity. This is the only thing the row carries, so it cannot be
          crushed by the controls that used to sit next to it (#749). */}
      <button
        type="button"
        onClick={() => setSheetOpen(true)}
        title={t("plugins.openDetails", { name })}
        className="flex items-center gap-3 min-w-0 flex-1 px-4 py-3 text-left rounded-l-md hover:bg-border-light/40 transition-colors cursor-pointer"
      >
        <div className="w-9 h-9 bg-border-light rounded-md flex items-center justify-center shrink-0">
          <PluginIcon name={plugin.manifest.icon} size={18} className="text-text-secondary" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="text-body font-semibold text-text truncate">{name}</span>
            {isPersonal && <PersonalBadge />}
          </div>
          <div className="mt-0.5 flex items-center gap-2 min-w-0">
            <StatusBadge status={plugin.status} />
            <span className="text-micro text-text-tertiary truncate">
              {t("integrations.deviceCount", { count: plugin.deviceCount })}
              {plugin.offlineDeviceCount > 0 && (
                <span className="text-warning-ink ml-1">
                  {t("integrations.offlineCount", { count: plugin.offlineDeviceCount })}
                </span>
              )}
            </span>
            {!plugin.enabled && (
              <span className="text-micro px-1.5 py-0.5 bg-border-light rounded-sm text-text-tertiary shrink-0">
                {t("plugins.disabledBadge")}
              </span>
            )}
          </div>
        </div>
      </button>

      {/* State and shortcuts. Uninstall deliberately lives in the sheet only:
          it used to sit 8px from the enable/disable toggle. */}
      <div className="flex items-center gap-1 shrink-0 pr-2 sm:pr-3">
        {hasUpdate && (
          <span className="text-micro px-1.5 py-0.5 bg-error/10 rounded-sm text-error font-mono shrink-0 flex items-center gap-0.5">
            <ArrowUpCircle size={10} />
            {plugin.latestVersion}
          </span>
        )}

        <div className="hidden sm:flex items-center gap-1">
          {hasUpdate && (
            <button
              onClick={handleUpdate}
              disabled={busyAction !== null}
              className="flex items-center gap-1 px-2.5 py-1 text-micro font-medium rounded-sm transition-colors cursor-pointer disabled:opacity-50 text-error hover:bg-error/10"
            >
              {busyAction === "update" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <>
                  <ArrowUpCircle size={12} />
                  {t("plugins.update")}
                </>
              )}
            </button>
          )}
          <button
            onClick={handleToggle}
            disabled={busyAction !== null}
            className={`
              px-2.5 py-1 text-micro font-medium rounded-sm transition-colors cursor-pointer disabled:opacity-50
              ${
                plugin.enabled
                  ? "text-text-tertiary hover:bg-border-light hover:text-text-secondary"
                  : "text-success/70 hover:bg-success/10 hover:text-success"
              }
            `}
          >
            {busyAction === "enable" || busyAction === "disable" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : plugin.enabled ? (
              t("plugins.disable")
            ) : (
              t("plugins.enable")
            )}
          </button>
        </div>

        <ChevronRight size={16} strokeWidth={1.5} className="text-text-tertiary shrink-0" />
      </div>

      {/* A refused action used to leave the row exactly as it was, which reads
          as "nothing happened" rather than "the server said no". */}
      {actionError && (
        <p role="alert" className="basis-full px-4 pb-3 -mt-1 text-caption text-error break-words">
          {actionError}
        </p>
      )}

      <PluginDetailSheet
        open={sheetOpen}
        onClose={closeSheet}
        name={name}
        description={getLocalizedDescription(plugin.manifest, lang)}
        icon={<PluginIcon name={plugin.manifest.icon} size={18} className="text-text-secondary" />}
        type="integration"
        installedVersion={plugin.manifest.version}
        latestVersion={plugin.latestVersion}
        author={plugin.manifest.author}
        source={plugin.source ?? "registry"}
        enabled={plugin.enabled}
        status={plugin.status}
        deviceCount={plugin.deviceCount}
        offlineDeviceCount={plugin.offlineDeviceCount}
        actionLoading={busyAction}
        actionError={actionError}
        confirmUninstall={confirmUninstall}
        onUpdate={() => handleUpdate()}
        onToggle={() => void handleToggle()}
        onUninstall={() => void handleUninstall()}
        needs={sheetOpen ? <PluginNeedsHint pluginId={plugin.manifest.id} /> : undefined}
      />

      {/* Personal plugin TOFU re-confirmation modal (spec 136) */}
      {updater.dialog}
    </div>
  );
}

// ── Store Tab ────────────────────────────────────────────────

function StoreTab({
  store,
  searching,
  query,
  installedIds,
  sources,
  lang,
  onRefresh,
}: {
  store: PluginManifest[];
  searching: boolean;
  query: string;
  installedIds: Set<string>;
  sources: PluginSource[];
  lang: string;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();

  const storeRow = (manifest: PluginManifest) => (
    <StoreRow
      key={manifest.id}
      manifest={manifest}
      installed={installedIds.has(manifest.id)}
      lang={lang}
      onRefresh={onRefresh}
    />
  );

  return (
    <div className="space-y-6">
      {store.length === 0 ? (
        searching ? (
          <NoResults query={query} />
        ) : (
          <div className="text-center py-10 text-text-tertiary text-body">
            <Package size={40} strokeWidth={1} className="mx-auto mb-3 text-text-tertiary/50" />
            {t("plugins.noPlugins")}
          </div>
        )
      ) : (
        <div className="space-y-2">{store.map(storeRow)}</div>
      )}

      {/* Personal sources management (spec 136) */}
      <PersonalSourcesSection sources={sources} onRefresh={onRefresh} />
    </div>
  );
}

// ── Store Row ────────────────────────────────────────────────

function StoreRow({
  manifest,
  installed,
  lang,
  onRefresh,
}: {
  manifest: PluginManifest & {
    compatible?: boolean;
    compatReason?: string;
    isOfficial?: boolean;
    tier?: PackageTier;
  };
  installed: boolean;
  lang: string;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const { install, installing, error, dialog } = usePackageInstall(manifest, onRefresh);
  const compatible = manifest.compatible !== false;
  const isOfficial = manifest.isOfficial !== false;
  const tier: PackageTier = manifest.tier ?? (isOfficial ? "official" : "community");

  return (
    <div className="card flex flex-col gap-3 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="flex items-start gap-3 min-w-0 flex-1">
        {/* Icon */}
        <div className="w-9 h-9 bg-border-light rounded-md flex items-center justify-center shrink-0">
          <PluginIcon name={manifest.icon} size={18} className="text-text-secondary" />
        </div>

        {/* Name + description */}
        <div className="min-w-0 flex-1">
          {/* Wrapping, so the badges push down instead of crushing the name (#749). */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-body font-semibold text-text truncate">
              {getLocalizedName(manifest, lang)}
            </span>
            {manifest.version && (
              <span className="text-micro px-1.5 py-0.5 bg-border-light rounded-sm text-text-tertiary font-mono shrink-0">
                {manifest.version}
              </span>
            )}
            {/* Community badge — owner is not in OFFICIAL_OWNERS (spec 089 C1).
              Users, not AlertTriangle: the tier means "third-party author,
              integrity verified", not "hazard" (#410). The caution icon lives
              in the install confirmation modal, where caution is the point. */}
            {tier === "community" && (
              <span
                className="text-micro px-1.5 py-0.5 bg-border-light text-text-secondary rounded-sm font-medium shrink-0 inline-flex items-center gap-1"
                title={t("plugins.community.badge.tooltip")}
              >
                <Users size={10} strokeWidth={2} />
                {t("plugins.community.badge")}
              </span>
            )}
            {/* Personal badge — user-added source (spec 136) */}
            {tier === "personal" && <PersonalBadge />}
          </div>
          <p className="text-caption text-text-secondary mt-0.5 line-clamp-2 sm:line-clamp-1">
            {getLocalizedDescription(manifest, lang)}
          </p>
          {manifest.author && (
            <span className="text-micro text-text-tertiary">
              {t("plugins.author")}
              {t("common.colon")}
              {manifest.author}
            </span>
          )}
        </div>
      </div>

      {/* Install button or installed badge */}
      <div className="shrink-0 self-end sm:self-auto">
        {installed ? (
          <span className="px-3 py-1.5 text-caption font-medium text-success bg-success/10 rounded-sm">
            {t("plugins.installed_badge")}
          </span>
        ) : compatible ? (
          <button
            onClick={install}
            disabled={installing}
            className="flex items-center gap-1.5 px-3 py-1.5 text-caption font-medium text-white bg-primary-fill hover:bg-primary-fill-hover rounded-sm transition-colors cursor-pointer disabled:opacity-50"
          >
            {installing ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                {t("plugins.installing")}
              </>
            ) : (
              <>
                <Download size={14} />
                {t("plugins.install")}
              </>
            )}
          </button>
        ) : (
          <span
            className="px-3 py-1.5 text-micro font-medium text-text-tertiary bg-border-light rounded-sm"
            title={manifest.compatReason}
          >
            {manifest.compatReason ?? t("plugins.incompatible")}
          </span>
        )}
      </div>

      {dialog}

      {error && (
        <p role="alert" className="basis-full text-caption text-error break-words">
          {error}
        </p>
      )}
    </div>
  );
}

// ── Status Badge ─────────────────────────────────────────────

function StatusBadge({ status }: { status: IntegrationStatus }) {
  const { t } = useTranslation();

  const config = {
    connected: { dot: "bg-success", text: "text-success" },
    disconnected: { dot: "bg-text-tertiary", text: "text-text-tertiary" },
    error: { dot: "bg-error", text: "text-error" },
    not_configured: { dot: "bg-text-tertiary", text: "text-text-tertiary" },
  };

  const { dot, text } = config[status];
  const label = status === "not_configured" ? "disconnected" : status;

  return (
    <span className={`inline-flex items-center gap-1.5 text-micro ${text} mt-0.5`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
      {t(`status.${label}`)}
    </span>
  );
}
