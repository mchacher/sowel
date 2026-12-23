import "../i18n/recipes";
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowUpCircle,
  CalendarClock,
  ChefHat,
  ChevronRight,
  Download,
  Droplets,
  Lightbulb,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Thermometer,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { refreshPluginStore } from "../api";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";
import { NoSearchResults, PackageSearch } from "../components/plugins/PackageSearch";
import { PersonalBadge } from "../components/plugins/PersonalConfirm";
import { PersonalSourcesSection } from "../components/plugins/PersonalSources";
import { UpdateAllBanner } from "../components/plugins/UpdateAllBanner";
import { usePackageInstall } from "../components/plugins/usePackageInstall";
import { RecipeIconTile } from "../components/recipes/RecipeIconTile";
import { RecipeStateLabel } from "../components/recipes/RecipeStateLabel";
import { useRecipePackages } from "../components/recipes/useRecipePackages";
import { useZoneOptions } from "../components/recipes/useZoneOptions";
import { btnSecondary, Refusal } from "../components/shared-access/ui";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import {
  categoryOf,
  groupByCategory,
  localizedDescription,
  localizedName,
  matchesQuery,
  type RecipeCategoryId,
} from "../lib/plugin-categories";
import { recipeUsage, shortRooms, type RecipeUsage } from "../lib/recipe-house";
import { useRecipes } from "../store/useRecipes";
import { useZones } from "../store/useZones";
import type { PackageTier, PluginInfo, PluginManifest } from "../types";

type Tab = "installed" | "catalogue";

const CATEGORY_ICONS: Record<RecipeCategoryId, LucideIcon> = {
  lighting: Lightbulb,
  climate: Thermometer,
  water: Droplets,
  schedule: CalendarClock,
  safety: ShieldAlert,
  energy: Zap,
  other: ChefHat,
};

/** Spec 242 — the recipes of the house: where each one runs, and the catalogue. */
export function RecipesPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language?.split("-")[0] ?? "en";
  const { data, error, reload } = useRecipePackages({ catalogue: true });
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "catalogue" ? "catalogue" : "installed";
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const instances = useRecipes((s) => s.instances);
  const zoneTree = useZones((s) => s.tree);
  const { allZones } = useZoneOptions(zoneTree);

  const usages = useMemo(
    () =>
      new Map(
        (data?.installed ?? []).map((p) => [
          p.manifest.id,
          recipeUsage(p.manifest.id, instances, allZones, p.enabled),
        ]),
      ),
    [data, instances, allZones],
  );

  const setTab = (next: Tab) =>
    setParams(next === "catalogue" ? { tab: "catalogue" } : {}, { replace: true });

  const refreshCatalogue = async () => {
    setRefreshing(true);
    try {
      await refreshPluginStore();
    } catch {
      // The reload below shows what the server still has, or its error.
    }
    await reload();
    setRefreshing(false);
  };

  const installed = data?.installed ?? [];
  const store = data?.store ?? [];
  const tabs = [
    { value: "installed" as const, label: t("recipes.house.installed"), n: installed.length },
    { value: "catalogue" as const, label: t("plugins.store"), n: store.length },
  ];

  return (
    <div className="p-4 sm:p-6">
      <div className="max-w-[1200px]">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="lg:mr-auto">
            <h1 className={TOP_LEVEL_H1}>{t("recipes.title")}</h1>
          </div>
          <SegmentedControl
            fill
            value={tab}
            onChange={setTab}
            label={t("recipes.title")}
            options={tabs.map(({ value, label, n }) => ({
              value,
              label: (
                <>
                  {label}
                  {data && <span className="ml-1.5 text-micro tabular-nums">{n}</span>}
                </>
              ),
            }))}
          />
          <PackageSearch
            value={query}
            onChange={setQuery}
            placeholder={t("recipes.house.search")}
            className="sm:w-[240px]"
          />
          {tab === "catalogue" && (
            <button
              type="button"
              onClick={() => void refreshCatalogue()}
              disabled={refreshing}
              className={`${btnSecondary} inline-flex items-center justify-center gap-1.5`}
            >
              <RefreshCw
                size={14}
                strokeWidth={1.5}
                className={refreshing ? "animate-spin" : undefined}
              />
              {t("plugins.refreshRegistry")}
            </button>
          )}
        </div>

        {error && (
          <div className="mb-4">
            <Refusal>{error}</Refusal>
          </div>
        )}
        {!data ? (
          !error && <Loader2 size={20} className="animate-spin text-text-tertiary" />
        ) : tab === "installed" ? (
          <>
            <UpdateAllBanner
              kind="recipes"
              plugins={installed}
              lang={lang}
              onRefresh={() => void reload()}
            />
            <InstalledRecipes
              installed={installed.filter((p) => matchesQuery(p.manifest, lang, query))}
              usages={usages}
              query={query}
              lang={lang}
              onCatalogue={() => setTab("catalogue")}
            />
          </>
        ) : (
          <div className="space-y-4">
            <Catalogue
              store={store.filter((m) => matchesQuery(m, lang, query))}
              query={query}
              lang={lang}
              onRefresh={() => void reload()}
            />
            <UnusedHint
              names={installed
                .filter((p) => usages.get(p.manifest.id)?.state === "unused")
                .map((p) => localizedName(p.manifest, lang))}
              onShow={() => setTab("installed")}
            />
            <PersonalSourcesSection sources={data.sources} onRefresh={() => void reload()} />
          </div>
        )}
      </div>
    </div>
  );
}

function InstalledRecipes({
  installed,
  usages,
  query,
  lang,
  onCatalogue,
}: {
  installed: PluginInfo[];
  usages: Map<string, RecipeUsage>;
  query: string;
  lang: string;
  onCatalogue: () => void;
}) {
  const { t } = useTranslation();
  if (installed.length === 0) {
    const searching = query.trim().length > 0;
    return (
      <NoSearchResults
        text={
          searching
            ? t("recipes.house.noResults", { query: query.trim() })
            : t("recipes.house.noneInstalled")
        }
      >
        <button
          type="button"
          onClick={onCatalogue}
          className="text-small text-primary hover:underline cursor-pointer"
        >
          {t("recipes.house.seeCatalogue")}
        </button>
      </NoSearchResults>
    );
  }
  return (
    <div className="lg:columns-2 gap-4">
      {groupByCategory(installed, (p) => p.manifest, lang).map(({ category, items }) => (
        <section key={category} className="card break-inside-avoid mb-4 overflow-hidden">
          <h2 className="flex items-center gap-2.5 px-4 py-3 text-lead font-semibold text-text">
            {createElement(CATEGORY_ICONS[category], {
              size: 16,
              strokeWidth: 1.5,
              "aria-hidden": true,
              className: "text-primary shrink-0",
            })}
            {t(`plugins.category.${category}`)}
            <span className="ml-auto text-small font-normal text-text-tertiary tabular-nums">
              {items.length}
            </span>
          </h2>
          <ul>
            {items.map((plugin) => (
              <RecipeRow
                key={plugin.manifest.id}
                plugin={plugin}
                usage={usages.get(plugin.manifest.id)!}
                lang={lang}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function RecipeRow({
  plugin,
  usage,
  lang,
}: {
  plugin: PluginInfo;
  usage: RecipeUsage;
  lang: string;
}) {
  const { t } = useTranslation();
  const { names, more } = shortRooms(usage.rooms);
  const rooms =
    usage.places.length === 0
      ? t("recipes.house.noRoomYet")
      : names === ""
        ? t(
            usage.places.some((p) => p.missing === "deleted")
              ? "recipes.house.deletedRoom"
              : "recipes.house.noRoom",
          )
        : more > 0
          ? t("recipes.house.roomsAndMore", { names, count: more })
          : names;
  return (
    <li className="border-t border-border-light">
      <Link
        to={`/recipes/${encodeURIComponent(plugin.manifest.id)}`}
        className="flex items-center gap-3 px-4 py-2.5 min-h-[56px] hover:bg-border-light/40 transition-colors"
      >
        <RecipeIconTile
          icon={plugin.manifest.icon}
          enabled={usage.state === "active"}
          alarm={false}
          className="shrink-0"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-body font-medium text-text">
            {localizedName(plugin.manifest, lang)}
          </span>
          <span className="block text-caption text-text-secondary truncate">{rooms}</span>
        </span>
        <span className="flex flex-col items-end gap-1 shrink-0">
          <RecipeStateLabel usage={usage} />
          {plugin.latestVersion && (
            <span
              className="inline-flex items-center gap-0.5 text-micro font-mono text-error"
              title={t("plugins.updateTo", { version: plugin.latestVersion })}
            >
              <ArrowUpCircle size={10} aria-hidden="true" />
              {plugin.latestVersion}
            </span>
          )}
        </span>
        <ChevronRight size={16} strokeWidth={1.5} className="text-text-tertiary shrink-0" />
      </Link>
    </li>
  );
}

function Catalogue({
  store,
  query,
  lang,
  onRefresh,
}: {
  store: PluginManifest[];
  query: string;
  lang: string;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  if (store.length === 0) {
    return query.trim().length > 0 ? (
      <NoSearchResults text={t("recipes.house.noResults", { query: query.trim() })} />
    ) : (
      <p className="card px-4 py-6 text-center text-small text-text-secondary">
        {t("recipes.house.allInstalled")}
      </p>
    );
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {store.map((manifest) => (
        <CatalogueCard key={manifest.id} manifest={manifest} lang={lang} onRefresh={onRefresh} />
      ))}
    </ul>
  );
}

function CatalogueCard({
  manifest,
  lang,
  onRefresh,
}: {
  manifest: PluginManifest & {
    compatible?: boolean;
    compatReason?: string;
    isOfficial?: boolean;
    tier?: PackageTier;
  };
  lang: string;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // An install outlives its card: once the user has gone elsewhere, its end must
  // not take them away from there.
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const { install, installing, error, dialog } = usePackageInstall(manifest, (id) => {
    if (shown.current) navigate(`/recipes/${encodeURIComponent(id)}?activate=1`);
    else onRefresh();
  });
  const tier: PackageTier =
    manifest.tier ?? (manifest.isOfficial === false ? "community" : "official");
  return (
    <li className="card flex flex-col gap-3 p-4">
      <div className="flex items-center gap-3">
        <RecipeIconTile icon={manifest.icon} enabled alarm={false} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 className="text-body font-semibold text-text">{localizedName(manifest, lang)}</h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-text-secondary">
            {t(`plugins.category.${categoryOf(manifest)}`)}
            {tier === "community" && (
              <span
                className="inline-flex items-center gap-1 text-micro px-1.5 py-0.5 bg-border-light rounded-sm font-medium"
                title={t("plugins.community.badge.tooltip")}
              >
                <Users size={10} strokeWidth={2} />
                {t("plugins.community.badge")}
              </span>
            )}
            {tier === "personal" && <PersonalBadge />}
          </p>
        </div>
      </div>
      <p className="flex-1 text-small text-text-secondary">
        {localizedDescription(manifest, lang)}
      </p>
      {manifest.compatible === false ? (
        <p className="text-caption text-text-tertiary">
          {manifest.compatReason ?? t("plugins.incompatible")}
        </p>
      ) : (
        <button
          type="button"
          onClick={install}
          disabled={installing}
          className={`${btnSecondary} inline-flex items-center justify-center gap-1.5`}
        >
          {installing ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Download size={14} strokeWidth={1.5} />
          )}
          {installing ? t("plugins.installing") : t("recipes.house.install")}
        </button>
      )}
      {error && <Refusal>{error}</Refusal>}
      {dialog}
    </li>
  );
}

function UnusedHint({ names, onShow }: { names: string[]; onShow: () => void }) {
  const { t } = useTranslation();
  if (names.length === 0) return null;
  return (
    <div className="card flex items-center gap-3 px-4 py-3">
      <ChefHat size={16} strokeWidth={1.5} className="text-primary shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-small font-semibold text-text">
          {t("recipes.house.unusedHint", { count: names.length })}
        </p>
        <p className="text-caption text-text-secondary">{names.join(", ")}</p>
      </div>
      <button type="button" onClick={onShow} className={btnSecondary}>
        {t("recipes.house.unusedShow", { count: names.length })}
      </button>
    </div>
  );
}
