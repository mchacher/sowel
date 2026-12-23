import "../i18n/services";
import "../i18n/connections";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import type { ExternalService, ServiceInstanceView } from "../types";
import { serviceTone } from "../lib/service-text";
import { providersOf } from "../lib/service-form";
import { PageHeader } from "../components/layout/PageHeader";
import { refreshPluginUpdateCount } from "../components/layout/usePluginUpdates";
import { UpdateAllBanner } from "../components/plugins/UpdateAllBanner";
import { btnPrimary } from "../components/shared-access/ui";
import { ServiceTrouble } from "../components/connections/ServiceTrouble";
import { Line, Lines, Waiting } from "../components/connections/bits";
import { ownerOf } from "../components/connections/catalog";
import { faultOf, faultRank, isLoud } from "../components/connections/faults";
import {
  addPath,
  CATALOGUE,
  externalPath,
  integrationPath,
  servicePath,
} from "../components/connections/paths";
import { capabilityName, faultText, nameOf } from "../components/connections/texts";
import { reloadHouse } from "../components/connections/house-store";
import { useHouse, type ConnectionsHouse } from "../components/connections/useHouse";

/** Spec 243 — the integrations of the house, then the services they run on. */
export function ConnectionsPage() {
  const { t } = useTranslation();
  const { house, error } = useHouse();
  if (!house) {
    return (
      <div className="p-4 sm:p-6 max-w-[760px]">
        <PageHeader title={t("connections.title")} />
        <Waiting error={error} />
      </div>
    );
  }
  const { integrations, core, instances, externals } = house;
  const empty =
    !arrivalOf(house) &&
    [integrations, core, instances, externals].every((list) => list.length === 0);
  return empty ? <Empty house={house} /> : <Content house={house} error={error} />;
}

/** The integration being added, before it is among the others: under way, or stopped. */
function arrivalOf({ setup, integrations }: ConnectionsHouse) {
  if (!setup?.integrationId || setup.status === "done") return null;
  const { integrationId: id, status } = setup;
  return integrations.some((i) => i.id === id) ? null : { id, failed: status === "failed" };
}

function Content({ house, error }: { house: ConnectionsHouse; error: string | null }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { integrations, core, instances, externals, entries, packages } = house;
  const entry = (id: string) => entries.find((e) => e.id === id);
  const rows = integrations
    .map((integration) => ({
      integration,
      name: entry(integration.id)?.name ?? integration.name,
      fault: faultOf(integration, house),
    }))
    .sort(
      (a, b) =>
        faultRank(a.fault) - faultRank(b.fault) ||
        b.integration.deviceCount - a.integration.deviceCount ||
        a.name.localeCompare(b.name),
    );
  const packs = packages.filter((p) => entry(p.manifest.id));
  const active = new Set(integrations.filter((i) => i.enabled !== false).map((i) => i.id));
  // The fault of a shared service is said once, here; its own, on the line of its integration.
  const arrival = arrivalOf(house);
  const troubles = instances.filter(
    (i) => i.plugins.some((id) => active.has(id)) && !ownerOf(i, entries),
  );
  return (
    <div className="p-4 sm:p-6 max-w-[760px]">
      <PageHeader
        title={t("connections.title")}
        actions={
          <Link to={CATALOGUE} className={`${btnPrimary} inline-flex items-center gap-2`}>
            <Plus size={16} strokeWidth={1.5} />
            {t("connections.add")}
          </Link>
        }
      />
      <div className="space-y-3 mb-6 empty:hidden">
        {error && <Waiting error={error} />}
        {troubles.map((service) => (
          <ServiceTrouble
            key={service.id}
            service={service}
            waiting={service.plugins
              .filter((id) => active.has(id))
              .map((id) => nameOf(id, entries))}
            onEdit={() => navigate(`${servicePath(service.id)}?edit`)}
          />
        ))}
      </div>
      <UpdateAllBanner
        plugins={packs}
        lang={i18n.language?.split("-")[0] ?? "en"}
        onRefresh={() => {
          void reloadHouse();
          refreshPluginUpdateCount();
        }}
      />
      <h2 className="text-lead font-semibold text-text mb-2">{t("connections.integrations")}</h2>
      {rows.length + core.length === 0 && !arrival ? (
        <p className="text-body text-text-secondary">{t("connections.noIntegration")}</p>
      ) : (
        <Lines>
          {arrival && (
            <Line
              to={addPath(arrival.id)}
              icon={entry(arrival.id)?.icon ?? "Plug"}
              name={nameOf(arrival.id, entries)}
              notes={[
                {
                  text: t(
                    arrival.failed ? "connections.setup.failed" : "connections.fault.installing",
                  ),
                  loud: arrival.failed,
                },
              ]}
            />
          )}
          {rows.map(({ integration, name, fault }) => (
            <Line
              key={integration.id}
              to={integrationPath(integration.id)}
              icon={entry(integration.id)?.icon ?? integration.icon}
              name={name}
              dim={fault?.kind === "paused"}
              notes={[
                ...(fault ? [{ text: faultText(fault, house, t), loud: isLoud(fault) }] : []),
                ...(integration.latestVersion ? [{ text: t("connections.updateReady") }] : []),
              ]}
              aside={t("connections.devices", { count: integration.deviceCount })}
            />
          ))}
          {core.map((line) => (
            <Line
              key={line.id}
              to="/solite"
              icon={line.icon}
              name={line.name}
              aside={t("connections.devices", { count: line.deviceCount })}
            />
          ))}
        </Lines>
      )}
      {instances.length + externals.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lead font-semibold text-text">{t("connections.services")}</h2>
          <p className="text-small text-text-secondary mb-2">{t("connections.servicesText")}</p>
          <Lines>
            {instances.map((service) => (
              <ServiceLine key={service.id} service={service} house={house} />
            ))}
            {externals.map((external) => (
              <ExternalLine key={external.key} external={external} house={house} />
            ))}
          </Lines>
        </section>
      )}
    </div>
  );
}

function ServiceLine({
  service,
  house,
}: {
  service: ServiceInstanceView;
  house: ConnectionsHouse;
}) {
  const { t } = useTranslation();
  const { state, plugins, usedBy, updateVersion } = service;
  const users = plugins.length > 0 ? plugins : usedBy;
  const names = users.map(
    (id) => house.instances.find((i) => i.id === id)?.name ?? nameOf(id, house.entries),
  );
  const tone = serviceTone(state);
  return (
    <Line
      to={servicePath(service.id)}
      icon={service.icon}
      name={service.name}
      notes={[
        ...(tone === "ok"
          ? []
          : [{ text: t(`services.state.${state}`), loud: tone !== "wait" && users.length > 0 }]),
        ...(updateVersion ? [{ text: t("connections.updateReady") }] : []),
      ]}
      aside={<UsedBy names={names} />}
    />
  );
}

function ExternalLine({ external, house }: { external: ExternalService; house: ConnectionsHouse }) {
  const { t } = useTranslation();
  const { capability, key, values, integrations, instances } = external;
  const address = Object.values(values).find(Boolean);
  const names = [
    ...integrations.map((id) => nameOf(id, house.entries)),
    ...(integrations.length > 0
      ? []
      : instances.flatMap((id) => house.instances.find((i) => i.id === id)?.name ?? [])),
  ];
  return (
    <Line
      to={externalPath(key)}
      icon={providersOf(capability, house.services)[0]?.icon ?? "Plug"}
      name={capabilityName(capability, house)}
      notes={[
        {
          text: address ? t("connections.need.elsewhere", { address }) : t("connections.elsewhere"),
        },
      ]}
      aside={<UsedBy names={names} />}
    />
  );
}

function UsedBy({ names }: { names: string[] }) {
  const { t } = useTranslation();
  if (names.length === 0) return t("connections.unused");
  return names.length === 1
    ? t("connections.for", { name: names[0] })
    : t("connections.forMany", { count: names.length });
}

/** Nothing yet: what most people start with. */
function Empty({ house }: { house: ConnectionsHouse }) {
  const { t } = useTranslation();
  return (
    <div className="p-4 sm:p-6 max-w-[640px]">
      <h1 className="text-title font-semibold text-text">{t("connections.empty.title")}</h1>
      <p className="text-body text-text-secondary mt-1 mb-5">{t("connections.empty.text")}</p>
      <Lines>
        {house.entries
          .filter((e) => e.featured && e.compatible)
          .map((e) => (
            <Line
              key={e.id}
              to={addPath(e.id)}
              icon={e.icon}
              name={e.name}
              notes={[{ text: e.examples }]}
            />
          ))}
      </Lines>
      <Link
        to={CATALOGUE}
        className="inline-block mt-4 text-small font-medium text-primary hover:underline"
      >
        {t("connections.empty.all")}
      </Link>
    </div>
  );
}
