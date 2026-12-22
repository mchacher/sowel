import "../../i18n/services";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { CircleCheck, Server } from "lucide-react";
import type { PluginRequirementView, ServiceIssue } from "../../types";
import { linkPluginRequirement } from "../../api";
import { useServices } from "../../store/useServices";
import { providersOf } from "../../lib/service-form";
import { serviceReasonText } from "../../lib/service-text";
import { PluginIcon } from "../plugins/PluginIcon";
import { btnPrimary, btnSecondary, Refusal } from "../shared-access/ui";
import { btnLink, Notice, ServiceStateLabel } from "./ServiceBits";
import { ServicePanel, type ServicePanelTarget } from "./ServicePanel";
import { useServiceActions } from "./useServiceActions";
import { usePluginNeeds } from "./usePluginNeeds";

/** Spec 238 (FR7) — the services a plugin uses or misses, in its panel. */
export function PluginNeeds({
  pluginId,
  needs,
  onChanged,
  onByHand,
}: {
  pluginId: string;
  needs: PluginRequirementView[];
  onChanged: () => void;
  /** « I already have one »: to the first setting it fills. */
  onByHand: (settingKey: string) => void;
}) {
  const { t } = useTranslation();
  const instances = useServices((s) => s.instances);
  const catalog = useServices((s) => s.catalog);
  const usable = useServices((s) => s.availability?.available === true);
  // A shadow copy only shows them (FR17).
  const shadow = useServices((s) => s.availability?.reason === "shadow");
  const [panel, setPanel] = useState<ServicePanelTarget | null>(null);
  const { running, error, run } = useServiceActions("");

  if (needs.length === 0) return null;
  const link = (capability: string, ids: string[]) =>
    void run(capability, async () => {
      await linkPluginRequirement(pluginId, capability, ids);
      onChanged();
    });

  return (
    <div>
      <h3 className="text-lead font-semibold text-text mb-3">{t("services.needs.title")}</h3>
      <ul className="bg-background rounded-md px-4 divide-y divide-border">
        {needs.map((need) => {
          const linked = instances.filter((i) => need.instances.includes(i.id));
          const others = instances.filter(
            (i) => !need.instances.includes(i.id) && i.provides.includes(need.capability),
          );
          const installable = providersOf(need.capability, catalog).filter((s) => s.compatible);
          const label = t(`services.capability.${need.capability}`);
          return (
            <li key={need.capability} className="py-3">
              {linked.map((instance) => (
                <div key={instance.id} className="flex items-center gap-3 py-1">
                  <PluginIcon
                    name={instance.icon}
                    size={16}
                    strokeWidth={1.5}
                    className="text-text-secondary shrink-0"
                  />
                  <Link to={`/services/${instance.id}`} className="min-w-0 flex-1">
                    <span className="block text-small font-medium text-text truncate">
                      {instance.name}
                    </span>
                    <span className="block text-caption text-text-tertiary">{label}</span>
                  </Link>
                  <ServiceStateLabel state={instance.state} />
                  <button
                    type="button"
                    className={btnLink}
                    disabled={running !== null || shadow}
                    aria-label={t("services.needs.detachName", { name: instance.name })}
                    onClick={() =>
                      link(
                        need.capability,
                        need.instances.filter((id) => id !== instance.id),
                      )
                    }
                  >
                    {t("services.needs.detach")}
                  </button>
                </div>
              ))}
              {linked.length === 0 && (
                <div className="flex items-center gap-3">
                  {need.met ? (
                    <CircleCheck
                      size={16}
                      strokeWidth={1.5}
                      className="text-text-tertiary shrink-0"
                    />
                  ) : (
                    <Server size={16} strokeWidth={1.5} className="text-text-secondary shrink-0" />
                  )}
                  <div>
                    <p className="text-small font-medium text-text">{label}</p>
                    <p className="text-caption text-text-tertiary">
                      {t(
                        need.met
                          ? "services.needs.byHand"
                          : need.optional
                            ? "services.needs.optional"
                            : "services.needs.nothing",
                      )}
                    </p>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-2 mt-2 empty:hidden">
                {(linked.length === 0 || need.multiple) &&
                  others.map((instance) => (
                    <button
                      key={instance.id}
                      type="button"
                      className={need.met ? btnSecondary : btnPrimary}
                      disabled={running !== null || shadow}
                      onClick={() => link(need.capability, [...need.instances, instance.id])}
                    >
                      {t("services.action.linkTo", { name: instance.name })}
                    </button>
                  ))}
                {!need.met && !shadow && others.length === 0 && (
                  <>
                    {installable.map((service) => (
                      <button
                        key={service.id}
                        type="button"
                        className={btnPrimary}
                        onClick={() =>
                          setPanel(
                            usable
                              ? { mode: "install", service, plugins: [pluginId] }
                              : { mode: "manual", service },
                          )
                        }
                      >
                        {t("services.panel.install", { name: service.name })}
                      </button>
                    ))}
                  </>
                )}
                {!need.met && need.settings.length > 0 && (
                  <button
                    type="button"
                    className={btnSecondary}
                    onClick={() => onByHand(need.settings[0])}
                  >
                    {t("services.needs.already")}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {error && <Refusal>{error}</Refusal>}
      {panel && <ServicePanel target={panel} onClose={() => setPanel(null)} onDone={onChanged} />}
    </div>
  );
}

/** Spec 238 (FR20) — the service that keeps an integration from connecting. */
export function ServiceIssueNotice({ issue }: { issue: ServiceIssue }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { running, error, act } = useServiceActions(issue.instanceId);
  const blocked = useServices((s) => s.availability?.available === false);
  const { action, name } = issue;
  const page = `/services/${issue.instanceId}`;
  return (
    <div>
      <Notice
        kind="warn"
        inset
        title={serviceReasonText(issue, issue.reason, t)}
        actions={
          <>
            {!blocked && (action === "start" || action === "restart") && (
              <button
                type="button"
                className={btnPrimary}
                disabled={running !== null}
                onClick={() => void act(action)}
              >
                {t(`services.issue.${action}`, { name })}
              </button>
            )}
            {!blocked && action === "choose_device" && (
              <button
                type="button"
                className={btnPrimary}
                onClick={() => navigate(`${page}?edit=1`)}
              >
                {t("services.action.chooseDevice")}
              </button>
            )}
            <Link to={page} className={btnLink}>
              {t("services.open")}
            </Link>
          </>
        }
      />
      {error && <Refusal>{error}</Refusal>}
    </div>
  );
}

/** The same, in one line, where a plugin has just been installed. */
export function PluginNeedsHint({ pluginId }: { pluginId: string }) {
  const { t } = useTranslation();
  const { needs } = usePluginNeeds(pluginId);
  const missing = needs.filter((need) => !need.met && !need.optional);
  if (missing.length === 0) return null;
  return (
    <Notice
      kind="info"
      inset
      title={t("services.needs.missing", {
        names: missing.map((need) => t(`services.capability.${need.capability}`)).join(", "),
      })}
      actions={
        <Link to={`/integrations?open=${encodeURIComponent(pluginId)}`} className={btnLink}>
          {t("services.needs.setUp")}
        </Link>
      }
    />
  );
}
