import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { CircleArrowUp, Unplug } from "lucide-react";
import type { ServiceInstanceView } from "../../types";
import { getPluginRequirements, linkPluginRequirement, recreateService } from "../../api";
import { useServices } from "../../store/useServices";
import { serviceReasonText, updateVersions } from "../../lib/service-text";
import { Dialog, Refusal } from "../shared-access/ui";
import { Notice } from "./ServiceBits";
import { useServiceActions } from "./useServiceActions";
import { btnDanger, btnDangerFill, btnPrimary, btnSecondary, btnText } from "../ui/buttons";

/**
 * Spec 238 — the one thing to settle on a service's page, the most urgent
 * first, with the action that settles it.
 */
export function ServiceBanner({
  instance,
  onEdit,
  onUpdate,
  onShowLogs,
}: {
  instance: ServiceInstanceView;
  onEdit: () => void;
  onUpdate: () => void;
  onShowLogs: () => void;
}) {
  const { t } = useTranslation();
  const { running, error, run, act } = useServiceActions(instance.id);
  const [confirmFresh, setConfirmFresh] = useState(false);
  const differs = useOtherSource(instance);
  const { name, state, stateReason: reason, pendingUpdate } = instance;

  const button = (kind: string, label: string, onClick: () => void) => (
    <button
      key={label}
      type="button"
      className={kind}
      disabled={running !== null}
      onClick={onClick}
    >
      {t(label)}
    </button>
  );
  const recreate = (label: string) =>
    button(btnPrimary, label, () => void run("recreate", () => recreateService(instance.id)));
  const logs = button(btnSecondary, "services.action.seeLogs", onShowLogs);
  const why = serviceReasonText(instance, reason, t);

  let notice: ReactNode = null;
  if (pendingUpdate === "undo") {
    notice = (
      <Notice
        kind="warn"
        title={t("services.banner.undo")}
        actions={recreate("services.action.goBack")}
      >
        {t("services.banner.undoText")}
      </Notice>
    );
  } else if (reason === "device_missing") {
    notice = (
      <Notice
        kind="warn"
        icon={Unplug}
        title={why}
        actions={
          <>
            {recreate("common.retry")}
            {button(btnSecondary, "services.action.chooseDevice", onEdit)}
          </>
        }
      >
        {t("services.banner.deviceText")}
      </Notice>
    );
  } else if (reason === "data_lost") {
    notice = (
      <Notice
        kind="error"
        title={why}
        actions={
          <>
            <Link to="/backup" className={btnPrimary}>
              {t("services.action.restoreBackup")}
            </Link>
            {button(btnDanger, "services.action.startFresh", () => setConfirmFresh(true))}
          </>
        }
      >
        {t("services.banner.dataLostText")}
      </Notice>
    );
  } else if (state === "missing" || state === "error" || state === "needs_attention") {
    notice = (
      <Notice
        kind={reason === "interrupted" ? "warn" : "error"}
        title={why}
        actions={
          <>
            {recreate(state === "missing" ? "services.action.recreate" : "common.retry")}
            {state === "error" && reason !== "interrupted" && logs}
          </>
        }
      />
    );
  } else if (state === "unhealthy") {
    notice = (
      <Notice
        kind="error"
        title={why}
        actions={
          <>
            {button(btnSecondary, "services.action.seeLogs", onShowLogs)}
            {button(btnSecondary, "services.action.restart", () => void act("restart"))}
          </>
        }
      />
    );
  } else if (pendingUpdate === "unproven") {
    notice = (
      <Notice
        kind="info"
        title={t("services.banner.unproven")}
        actions={button(btnPrimary, "services.action.start", () => void act("start"))}
      >
        {t("services.banner.unprovenText")}
      </Notice>
    );
  } else if (differs) {
    notice = (
      <Notice
        kind="warn"
        title={t("services.banner.differs", { name })}
        actions={
          differs.source ? (
            <button
              type="button"
              className={btnPrimary}
              disabled={running !== null}
              onClick={() => void run("link", differs.link)}
            >
              {t("services.action.linkTo", { name: differs.source })}
            </button>
          ) : (
            button(btnSecondary, "services.action.edit", onEdit)
          )
        }
      >
        {t("services.banner.differsText")}
      </Notice>
    );
  } else if (instance.updateVersion) {
    notice = (
      <Notice
        kind="info"
        icon={CircleArrowUp}
        title={t("services.banner.update", { name, version: updateVersions(instance).to })}
        actions={
          <>
            {button(btnSecondary, "services.action.update", onUpdate)}
            <a
              href={instance.changelog}
              target="_blank"
              rel="noopener noreferrer"
              className={btnText}
            >
              {t("services.action.changelog")}
            </a>
          </>
        }
      >
        {t("services.banner.updateText")}
      </Notice>
    );
  }

  return (
    <>
      {notice}
      {error && <Refusal>{error}</Refusal>}
      {confirmFresh && (
        <Dialog title={t("services.fresh.title", { name })} onClose={() => setConfirmFresh(false)}>
          <p className="text-small text-text-secondary">{t("services.fresh.text")}</p>
          <div className="flex justify-end gap-2 mt-4">
            <button type="button" className={btnSecondary} onClick={() => setConfirmFresh(false)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className={btnDangerFill}
              onClick={() => {
                setConfirmFresh(false);
                void run("fresh", () => recreateService(instance.id, true));
              }}
            >
              {t("services.action.startFresh")}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

/** A plugin fed by this service, but that takes what the service uses elsewhere. */
function useOtherSource(instance: ServiceInstanceView): {
  capability: string;
  /** Name of the service both could use; null when it is not one of Sowel's. */
  source: string | null;
  link: () => Promise<void>;
} | null {
  const instances = useServices((s) => s.instances);
  const [found, setFound] = useState<{ plugin: string; capability: string } | null>(null);
  const [round, setRound] = useState(0);
  const plugins = instance.plugins.join(",");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let next: typeof found = null;
      for (const plugin of plugins ? plugins.split(",") : []) {
        const needs = await getPluginRequirements(plugin).catch(() => []);
        const need = needs.find((n) => n.differsFrom.includes(instance.id));
        if (need) next = { plugin, capability: need.capability };
      }
      if (!cancelled) setFound(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [instance.id, instance.updatedAt, plugins, round]);

  if (!found) return null;
  const source = instances.find((i) => i.id === instance.requires[found.capability]);
  return {
    capability: found.capability,
    source: source?.name ?? null,
    link: async () => {
      await linkPluginRequirement(found.plugin, found.capability, source ? [source.id] : []);
      setRound((n) => n + 1);
    },
  };
}
