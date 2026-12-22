import "../i18n/services";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  ChevronRight,
  CircleArrowUp,
  ExternalLink,
  Loader2,
  Play,
  Plus,
  RotateCw,
  Square,
  type LucideIcon,
} from "lucide-react";
import type { ServiceCatalogItem, ServiceInstanceView } from "../types";
import { useServices } from "../store/useServices";
import { localized, serviceReasonText, serviceTone, updateVersions } from "../lib/service-text";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";
import { PluginIcon } from "../components/plugins/PluginIcon";
import { btnPrimary, btnSecondary, iconBtn } from "../components/shared-access/ui";
import { Notice, ServiceStateLabel } from "../components/services/ServiceBits";
import { ServicePanel, type ServicePanelTarget } from "../components/services/ServicePanel";
import { useServiceActions } from "../components/services/useServiceActions";

/** Spec 238 — Administration, « Services »: what Sowel runs, and what it can install. */
export function ServicesPage() {
  const { t } = useTranslation();
  const { instances, loaded, error, availability, catalog, refresh, loadCatalog } = useServices();
  const [panel, setPanel] = useState<ServicePanelTarget | null>(null);
  const install = useServices((s) => s.install);
  const clearInstall = useServices((s) => s.clearInstall);

  useEffect(() => {
    void refresh();
    void loadCatalog();
  }, [refresh, loadCatalog]);

  const usable = availability?.available === true;
  const offered = catalog.filter(
    (s) => s.manifest.multiple || !instances.some((i) => i.serviceId === s.id),
  );

  return (
    <div className="p-4 sm:p-6">
      <div className="lg:mb-5">
        <h1 className={TOP_LEVEL_H1}>{t("services.title")}</h1>
      </div>
      {!loaded ? (
        <Loader2 size={20} className="animate-spin text-text-tertiary" />
      ) : (
        <div className="max-w-[720px] space-y-6">
          {error && (
            <Notice
              kind="error"
              title={error}
              actions={
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={() => {
                    void refresh();
                    void loadCatalog();
                  }}
                >
                  {t("common.retry")}
                </button>
              }
            />
          )}
          {/* Its panel was closed meanwhile: nobody else would say it. */}
          {!panel && install?.status === "failed" && (
            <Notice
              kind="error"
              title={t("services.install.failedOf", {
                name:
                  catalog.find((s) => s.id === install.serviceIds[install.current])?.name ??
                  install.serviceIds[install.current],
              })}
              actions={
                <button type="button" className={btnSecondary} onClick={clearInstall}>
                  {t("common.close")}
                </button>
              }
            >
              {install.refusal ?? t("services.install.noReason")}
            </Notice>
          )}
          {availability && !usable && (
            <Notice kind="info" title={t(`services.unavailable.${availability.reason}`)}>
              {availability.reason !== "shadow" && t("services.unavailable.byHand")}
            </Notice>
          )}
          {instances.length > 0 && (
            <section>
              <h2 className="text-body font-semibold text-text mb-2">{t("services.installed")}</h2>
              <ul className="space-y-2">
                {instances.map((instance) => (
                  <InstanceRow key={instance.id} instance={instance} usable={usable} />
                ))}
              </ul>
            </section>
          )}
          {offered.length > 0 && availability?.reason !== "shadow" && (
            <section>
              <h2 className="text-body font-semibold text-text mb-2">{t("services.available")}</h2>
              <ul className="space-y-2">
                {offered.map((service) => (
                  <CatalogRow
                    key={service.id}
                    service={service}
                    another={instances.some((i) => i.serviceId === service.id)}
                    blocked={blockedBy(service, availability)}
                    byHand={!usable}
                    onInstall={() => setPanel({ mode: usable ? "install" : "manual", service })}
                  />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      {panel && <ServicePanel target={panel} onClose={() => setPanel(null)} />}
    </div>
  );
}

/** Why this machine cannot run a service, as a key of the locales. */
function blockedBy(
  service: ServiceCatalogItem,
  availability: ReturnType<typeof useServices.getState>["availability"],
): string | null {
  if (!service.compatible) return "sowel_too_old";
  if (!availability?.available) return null;
  const { architecture, hostNetwork } = availability;
  if (architecture && !service.architectures.includes(architecture)) return "architecture";
  return service.manifest.network === "host" && !hostNetwork ? "host_network" : null;
}

const TILE =
  "w-9 h-9 bg-border-light rounded-md flex items-center justify-center shrink-0 text-text-secondary";
const VERSION =
  "text-micro px-1.5 py-0.5 bg-border-light rounded-sm text-text-tertiary font-mono shrink-0";

function InstanceRow({ instance, usable }: { instance: ServiceInstanceView; usable: boolean }) {
  const { t } = useTranslation();
  const instances = useServices((s) => s.instances);
  const { running, error, act, openUi } = useServiceActions(instance.id);
  const { name, state, stateReason, busy, updateVersion } = instance;
  const on = state === "running" || state === "unhealthy" || state === "starting";
  const users = instances.filter((i) => instance.usedBy.includes(i.id)).map((i) => i.name);
  const tone = serviceTone(state);
  const about =
    tone === "warn" || tone === "error" ? (
      <span className="text-text-secondary">{serviceReasonText(instance, stateReason, t)}</span>
    ) : updateVersion ? (
      <span className="inline-flex items-center gap-1 text-primary font-medium">
        <CircleArrowUp size={12} strokeWidth={1.5} />
        {t("services.updateTo", { version: updateVersions(instance).to })}
      </span>
    ) : users.length > 0 ? (
      t("services.usedBy", { names: users.join(", ") })
    ) : null;

  return (
    <li className="card">
      <div className="relative flex items-center gap-3 px-4 py-3">
        <div className={TILE}>
          <PluginIcon name={instance.icon} size={18} strokeWidth={1.5} />
        </div>
        <div className="min-w-0 flex-1 sm:flex-none sm:w-[220px]">
          <div className="flex items-center gap-2">
            {/* The whole row opens the page; its buttons stay above. */}
            <Link
              to={`/services/${instance.id}`}
              className="text-body font-semibold text-text truncate after:absolute after:inset-0"
            >
              {name}
            </Link>
            <span className={VERSION}>{instance.upstreamVersion}</span>
          </div>
          <ServiceStateLabel state={state} />
          <div className="sm:hidden text-caption text-text-tertiary">{about}</div>
        </div>
        <div className="hidden sm:block flex-1 min-w-0 text-caption text-text-tertiary">
          {about}
        </div>
        {usable && !busy && (
          <div className="relative hidden sm:flex items-center gap-0.5">
            {instance.hasUi && state === "running" && (
              <RowButton
                icon={ExternalLink}
                label={t("services.action.openUi")}
                loading={running === "open"}
                onClick={() => void openUi()}
              />
            )}
            {on ? (
              <>
                <RowButton
                  icon={Square}
                  label={t("services.action.stop")}
                  loading={running === "stop"}
                  onClick={() => void act("stop")}
                />
                <RowButton
                  icon={RotateCw}
                  label={t("services.action.restart")}
                  loading={running === "restart"}
                  onClick={() => void act("restart")}
                />
              </>
            ) : (
              state === "stopped" && (
                <RowButton
                  icon={Play}
                  label={t("services.action.start")}
                  loading={running === "start"}
                  onClick={() => void act("start")}
                />
              )
            )}
          </div>
        )}
        <ChevronRight size={16} strokeWidth={1.5} className="text-text-tertiary shrink-0" />
      </div>
      {error && (
        <p role="alert" className="px-4 pb-3 text-caption text-error">
          {error}
        </p>
      )}
    </li>
  );
}

function RowButton({
  icon: Icon,
  label,
  loading,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  loading: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={iconBtn}
      title={label}
      aria-label={label}
      disabled={loading}
      onClick={onClick}
    >
      {loading ? (
        <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
      ) : (
        <Icon size={14} strokeWidth={1.5} />
      )}
    </button>
  );
}

function CatalogRow({
  service,
  another,
  blocked,
  byHand,
  onInstall,
}: {
  service: ServiceCatalogItem;
  another: boolean;
  blocked: string | null;
  byHand: boolean;
  onInstall: () => void;
}) {
  const { t } = useTranslation();
  return (
    <li className="card flex flex-wrap items-center gap-3 px-4 py-3">
      <div className={TILE}>
        <PluginIcon name={service.icon} size={18} strokeWidth={1.5} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-body font-semibold text-text truncate">{service.name}</span>
          <span className={VERSION}>{service.upstreamVersion}</span>
        </div>
        <p className="text-caption text-text-tertiary">
          {blocked ? t(`services.error.${blocked}`) : localized(service.description)}
        </p>
      </div>
      {!blocked && (
        <button
          type="button"
          className={`${another || byHand ? btnSecondary : btnPrimary} inline-flex items-center justify-center gap-1.5 w-full sm:w-auto`}
          onClick={onInstall}
        >
          {another && !byHand && <Plus size={14} strokeWidth={1.5} />}
          {t(byHand ? "services.byHand" : another ? "services.addAnother" : "services.installIt")}
        </button>
      )}
    </li>
  );
}
