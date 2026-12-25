import "../i18n/services";
import "../i18n/connections";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import type { ServiceInstanceView } from "../types";
import { serviceTone, updateVersions } from "../lib/service-text";
import { useServices } from "../store/useServices";
import { useIsMobile } from "../hooks/useIsMobile";
import { PageAddButton, PageHeader } from "../components/layout/PageHeader";
import { refreshPluginUpdateCount } from "../components/layout/usePluginUpdates";
import { bannerDoesIt } from "../components/plugins/banner-updates";
import { UpdateAllBanner } from "../components/plugins/UpdateAllBanner";
import { UpdateCheckLine } from "../components/plugins/UpdateCheckLine";
import { asksOnUpdate, runServiceUpdate } from "../components/services/update";
import { ServiceTrouble } from "../components/connections/ServiceTrouble";
import { Line, Lines, Waiting } from "../components/connections/bits";
import { ownerOf } from "../components/connections/catalog";
import { faultOf, faultRank } from "../components/connections/faults";
import { ExternalRow, IntegrationRow, ServiceRow } from "../components/connections/HouseRows";
import { StatusRow } from "../components/connections/StatusRow";
import { addPath, CATALOGUE, servicePath } from "../components/connections/paths";
import { nameOf } from "../components/connections/texts";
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

const works = (service: ServiceInstanceView) =>
  service.plugins.length + service.usedBy.length === 0 ||
  ["ok", "wait"].includes(serviceTone(service.state));

function Content({ house, error }: { house: ConnectionsHouse; error: string | null }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const mobile = useIsMobile();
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
  const usable = useServices((s) => s.availability?.available === true);
  // Those in fault first, as above.
  const services = [...instances].sort((a, b) => Number(works(a)) - Number(works(b)));
  const troubles = instances.filter(
    (i) => i.plugins.some((id) => active.has(id)) && !ownerOf(i, entries),
  );
  const serviceUpdates = instances
    .filter((i) => i.updateVersion && !i.busy)
    .map((i) => {
      const asks = asksOnUpdate(i, house.services);
      return {
        id: i.id,
        name: i.name,
        version: updateVersions(i).to,
        asks,
        update: usable && !asks ? () => runServiceUpdate(i, t) : null,
      };
    });
  const updateAbove = bannerDoesIt(packs, serviceUpdates);
  return (
    <div className="p-4 sm:p-6 max-w-[760px]">
      <PageHeader
        title={t("connections.title")}
        className={mobile ? "" : "mb-1"}
        actions={!mobile && <PageAddButton label={t("connections.add")} to={CATALOGUE} />}
      />
      <UpdateCheckLine
        pending={packs.filter((p) => p.latestVersion).length + serviceUpdates.length}
        onChecked={reloadHouse}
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
        services={serviceUpdates}
        lang={i18n.language?.split("-")[0] ?? "en"}
        onRefresh={async () => {
          await reloadHouse();
          refreshPluginUpdateCount();
        }}
      />
      <div className="flex items-center justify-between gap-3 mb-2">
        <h2 className="text-lead font-semibold text-text">{t("connections.integrations")}</h2>
        {mobile && <PageAddButton label={t("connections.add")} to={CATALOGUE} />}
      </div>
      {rows.length + core.length === 0 && !arrival ? (
        <p className="text-body text-text-secondary">{t("connections.noIntegration")}</p>
      ) : (
        <Lines>
          {arrival && (
            <StatusRow
              to={addPath(arrival.id)}
              icon={entry(arrival.id)?.icon ?? "Plug"}
              name={nameOf(arrival.id, entries)}
              state={
                arrival.failed
                  ? { tone: "warn", text: t("connections.setup.failed") }
                  : { tone: "wait", text: t("connections.fault.installing") }
              }
            />
          )}
          {rows.map(({ integration, name, fault }) => (
            <IntegrationRow
              key={integration.id}
              integration={integration}
              name={name}
              icon={integration.icon}
              fault={fault}
              house={house}
              updateAbove={updateAbove}
            />
          ))}
          {core.map((line) => (
            <StatusRow
              key={line.id}
              to="/solite"
              icon={line.icon}
              name={line.name}
              state={
                line.status === "connected"
                  ? { tone: "ok", text: t("status.connected") }
                  : { tone: "error", text: t("connections.fault.down") }
              }
              detail={t("connections.devices", { count: line.deviceCount })}
            />
          ))}
        </Lines>
      )}
      {instances.length + externals.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lead font-semibold text-text">{t("connections.services")}</h2>
          <p className="text-small text-text-secondary mb-2">{t("connections.servicesText")}</p>
          <Lines>
            {services.map((service) => (
              <ServiceRow
                key={service.id}
                service={service}
                house={house}
                updateAbove={updateAbove}
              />
            ))}
            {externals.map((external) => (
              <ExternalRow key={external.key} external={external} house={house} />
            ))}
          </Lines>
        </section>
      )}
    </div>
  );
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
