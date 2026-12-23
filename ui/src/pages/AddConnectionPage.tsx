import "../i18n/services";
import "../i18n/connections";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { RefreshCw, Users } from "lucide-react";
import { refreshPluginStore } from "../api";
import { apiErrorText } from "../lib/api-error";
import { normalizeForSearch } from "../lib/plugin-categories";
import { providersOf } from "../lib/service-form";
import { blockedBy } from "../lib/service-blocked";
import { localized } from "../lib/service-text";
import { useServices } from "../store/useServices";
import { refreshPluginUpdateCount } from "../components/layout/usePluginUpdates";
import { NoSearchResults, PackageSearch } from "../components/plugins/PackageSearch";
import { PersonalBadge } from "../components/plugins/PersonalConfirm";
import { PersonalSourcesSection } from "../components/plugins/PersonalSources";
import { Notice } from "../components/services/ServiceBits";
import { ServicePanel, type ServicePanelTarget } from "../components/services/ServicePanel";
import { btnSecondary, Refusal } from "../components/shared-access/ui";
import { Line, Lines, SubPage } from "../components/connections/bits";
import { GROUPS, matches, type Entry } from "../components/connections/catalog";
import {
  addPath,
  CONNECTIONS,
  integrationPath,
  servicePath,
} from "../components/connections/paths";
import { listNames } from "../components/connections/texts";
import { reloadHouse } from "../components/connections/house-store";
import { useHouse, type ConnectionsHouse } from "../components/connections/useHouse";

/** Spec 243 (FR4) — everything that can be added, by brand or kind of device. */
export function AddConnectionPage() {
  const { t } = useTranslation();
  const { house, error } = useHouse();
  return (
    <SubPage
      back={{ to: CONNECTIONS, label: t("connections.title") }}
      ready={house !== null}
      error={error}
    >
      {house && <Catalogue house={house} />}
    </SubPage>
  );
}

/** What one must own, in a few words: said by the catalogue, else read from the needs. */
function useOwned(house: ConnectionsHouse): (entry: Entry) => string {
  const { t } = useTranslation();
  return (entry) => {
    if (entry.own) return entry.own;
    if (entry.account) return t("connections.catalogue.account", { account: entry.account });
    const needed = entry.requires
      .filter((r) => !r.optional)
      .flatMap((r) => providersOf(r.capability, house.services)[0]?.name ?? []);
    return needed.length > 0
      ? t("connections.catalogue.with", { names: listNames(needed, t) })
      : "";
  };
}

function Catalogue({ house }: { house: ConnectionsHouse }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owned = useOwned(house);
  const installed = new Set(house.integrations.map((i) => i.id));
  const found = house.entries.filter((e) =>
    matches(
      e,
      query,
      e.requires.flatMap((r) => providersOf(r.capability, house.services).map((s) => s.name)),
    ),
  );

  const refresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await refreshPluginStore();
      await Promise.all([reloadHouse(), useServices.getState().loadCatalog()]);
      refreshPluginUpdateCount();
    } catch (err) {
      setError(apiErrorText(err, t));
    }
    setRefreshing(false);
  };

  return (
    <>
      <h1 className="text-title font-semibold text-text">{t("connections.catalogue.title")}</h1>
      <div className="flex flex-wrap gap-3 mt-4 mb-6">
        <PackageSearch
          value={query}
          onChange={setQuery}
          placeholder={t("connections.catalogue.search")}
          className="flex-1 min-w-[200px]"
        />
        <button
          type="button"
          className={`${btnSecondary} inline-flex items-center gap-1.5`}
          disabled={refreshing}
          onClick={() => void refresh()}
        >
          <RefreshCw
            size={14}
            strokeWidth={1.5}
            className={refreshing ? "animate-spin" : undefined}
          />
          {t("plugins.refreshRegistry")}
        </button>
      </div>
      {error && <Refusal>{error}</Refusal>}
      <div className="space-y-6">
        {[...GROUPS, "other"].map((group) => {
          const entries = found.filter((e) => e.group === group);
          if (entries.length === 0) return null;
          return (
            <section key={group}>
              <h2 className="text-small font-semibold text-text-secondary mb-2">
                {t(`connections.group.${group}`)}
              </h2>
              <Lines>
                {entries.map((e) => (
                  <Line
                    key={e.id}
                    to={installed.has(e.id) ? integrationPath(e.id) : addPath(e.id)}
                    icon={e.icon}
                    name={e.name}
                    badge={<TierBadge entry={e} />}
                    notes={[
                      { text: e.examples },
                      ...(e.compatible ? [] : [{ text: t("services.error.sowel_too_old") }]),
                    ]}
                    aside={installed.has(e.id) ? t("connections.catalogue.added") : owned(e)}
                    asideBelow
                  />
                ))}
              </Lines>
            </section>
          );
        })}
        <Services house={house} query={query} alone={found.length === 0} />
        <PersonalSourcesSection sources={house.sources} onRefresh={() => void reloadHouse()} />
      </div>
    </>
  );
}

function TierBadge({ entry }: { entry: Entry }) {
  const { t } = useTranslation();
  if (entry.tier === "personal") return <PersonalBadge />;
  if (entry.tier !== "community") return null;
  return (
    <span
      className="text-micro px-1.5 py-0.5 bg-border-light text-text-secondary rounded-sm font-medium shrink-0 inline-flex items-center gap-1"
      title={t("plugins.community.badge.tooltip")}
    >
      <Users size={10} strokeWidth={2} />
      {t("plugins.community.badge")}
    </span>
  );
}

/** For who wants a service on its own; an integration brings those it needs. */
function Services({
  house,
  query,
  alone,
}: {
  house: ConnectionsHouse;
  query: string;
  /** No integration was found. */
  alone: boolean;
}) {
  const { t } = useTranslation();
  const availability = useServices((s) => s.availability);
  const install = useServices((s) => s.install);
  const clearInstall = useServices((s) => s.clearInstall);
  const [panel, setPanel] = useState<ServicePanelTarget | null>(null);
  const { instances, services, setup } = house;
  const usable = availability?.available === true;
  const words = normalizeForSearch(query.trim());
  const said = (text: string) => normalizeForSearch(text).includes(words);
  // Looked for by its name, one already there is found too.
  const present = words ? instances.filter((i) => said(i.name)) : [];
  const offered = services.filter(
    (s) =>
      (s.manifest.multiple || !instances.some((i) => i.serviceId === s.id)) &&
      said(`${s.name} ${localized(s.description)}`),
  );
  const failed = !panel && install?.status === "failed" ? install : null;
  const failedId = failed?.serviceIds[failed.current];
  const installing = setup?.status === "running" || install?.status === "running";
  const nothing = present.length + offered.length === 0;

  return (
    <>
      {nothing && alone && (
        <NoSearchResults text={t("connections.catalogue.nothing", { query: query.trim() })}>
          <Link to="/recipes" className="text-small text-primary hover:underline">
            {t("plugins.search.seeRecipes")}
          </Link>
        </NoSearchResults>
      )}
      {(!nothing || failed) && (
        <section>
          <h2 className="text-small font-semibold text-text-secondary">
            {t("connections.services")}
          </h2>
          <p className="text-small text-text-tertiary mb-2">
            {t(installing ? "connections.catalogue.installing" : "connections.catalogue.services")}
          </p>
          <div className="space-y-3">
            {failed && (
              <Notice
                kind="error"
                title={t("services.install.failedOf", {
                  name: services.find((s) => s.id === failedId)?.name ?? failedId,
                })}
                actions={
                  <button type="button" className={btnSecondary} onClick={clearInstall}>
                    {t("common.close")}
                  </button>
                }
              >
                {failed.refusal ?? t("services.install.noReason")}
              </Notice>
            )}
            {availability && !usable && (
              <Notice kind="info" title={t(`services.unavailable.${availability.reason}`)}>
                {availability.reason !== "shadow" && t("services.unavailable.byHand")}
              </Notice>
            )}
            {!nothing && (
              <Lines>
                {present.map((i) => (
                  <Line
                    key={i.id}
                    to={servicePath(i.id)}
                    icon={i.icon}
                    name={i.name}
                    aside={t("connections.need.installed")}
                  />
                ))}
                {availability?.reason !== "shadow" &&
                  offered.map((service) => {
                    const blocked = blockedBy(service, availability);
                    return (
                      <Line
                        key={service.id}
                        icon={service.icon}
                        name={service.name}
                        notes={[
                          {
                            text: blocked
                              ? t(`services.error.${blocked}`)
                              : localized(service.description),
                          },
                        ]}
                        aside={!usable && !blocked ? t("services.byHand") : undefined}
                        disabled={blocked !== null || (usable && installing)}
                        onClick={() => setPanel({ mode: usable ? "install" : "manual", service })}
                      />
                    );
                  })}
              </Lines>
            )}
          </div>
        </section>
      )}
      {panel && <ServicePanel target={panel} onClose={() => setPanel(null)} />}
    </>
  );
}
