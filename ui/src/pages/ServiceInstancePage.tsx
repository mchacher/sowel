import "../i18n/services";
import "../i18n/connections";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Pencil,
  Play,
  RotateCw,
  Square,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { ServiceInstanceView } from "../types";
import { serviceKey, useUpdates } from "../store/useUpdates";
import { useServices } from "../store/useServices";
import { localized, shownInput } from "../lib/service-text";
import { UndoneNotice } from "../components/services/UndoneNotice";
import { PluginIcon } from "../components/plugins/PluginIcon";
import { btnPrimary, btnSecondary, Dialog, Refusal } from "../components/shared-access/ui";
import { Notice, OperationSteps, ServiceStateLabel } from "../components/services/ServiceBits";
import { ServiceBanner } from "../components/services/ServiceBanner";
import { ServiceLogs } from "../components/services/ServiceLogs";
import { ServicePanel, type ServicePanelTarget } from "../components/services/ServicePanel";
import { StopDialog } from "../components/services/StopDialog";
import { asksOnUpdate, runServiceUpdate } from "../components/services/update";
import { UninstallDialog } from "../components/services/UninstallDialog";
import { Fact, Links, SubPage } from "../components/connections/bits";
import { ownerOf } from "../components/connections/catalog";
import { Credentials } from "../components/connections/Credentials";
import { DeviceAccess } from "../components/connections/DeviceAccess";
import { deviceAccessOf } from "../components/connections/needs";
import {
  CONNECTIONS,
  externalPath,
  integrationPath,
  servicePath,
} from "../components/connections/paths";
import { capabilityName, cutOffBy, listNames, nameOf } from "../components/connections/texts";
import { useHouse, type ConnectionsHouse } from "../components/connections/useHouse";
import { useServiceActions } from "../components/services/useServiceActions";

/** Spec 238 — everything about one service, on one page. */
export function ServiceInstancePage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { house, error } = useHouse();
  const instance = house?.instances.find((i) => i.id === id);
  const navigate = useNavigate();

  // Uninstalled while it is shown, here or from another screen.
  const seen = useRef(false);
  useEffect(() => {
    if (instance) seen.current = true;
    else if (seen.current) navigate(CONNECTIONS, { replace: true });
  }, [instance, navigate]);

  return (
    <SubPage
      back={{ to: CONNECTIONS, label: t("connections.title") }}
      ready={house !== null}
      error={error}
    >
      {house && instance ? (
        <InstanceBody key={instance.id} instance={instance} house={house} />
      ) : (
        <Notice kind="info" title={t("services.error.unknown_instance")} />
      )}
    </SubPage>
  );
}

function InstanceBody({
  instance,
  house,
}: {
  instance: ServiceInstanceView;
  house: ConnectionsHouse;
}) {
  const { t } = useTranslation();
  const availability = useServices((s) => s.availability);
  const catalog = useServices((s) => s.catalog);
  const steps = useServices((s) => s.progress[instance.id]);
  const { running, error, act, openUi } = useServiceActions(instance.id);
  const tracked = useUpdates((s) => s.items[serviceKey(instance.id)]);
  // One that failed on the way is told below, with what came back.
  const refused = instance.updateVersion && typeof tracked === "object" ? tracked.error : null;
  const [panel, setPanel] = useState<ServicePanelTarget | null>(null);
  const [uninstalling, setUninstalling] = useState(false);
  const [stopping, setStopping] = useState(false);
  const logs = useRef<HTMLElement>(null);
  const [query, setQuery] = useSearchParams();

  const { state, busy } = instance;
  const usable = availability?.available === true;
  const free = usable && !busy;
  const on = state === "running" || state === "unhealthy" || state === "starting";
  const edit = () => setPanel({ mode: "edit", instance });

  // From a plugin's panel: « Choose the dongle » opens the form itself.
  const asked = query.has("edit");
  useEffect(() => {
    if (!asked || !free) return;
    setPanel({ mode: "edit", instance });
    setQuery({}, { replace: true });
  }, [asked, free, instance, setQuery]);

  // From the menu of the list: « See the log ».
  const askedLogs = query.has("logs");
  useEffect(() => {
    if (!askedLogs || !logs.current) return;
    logs.current.scrollIntoView();
    setQuery({}, { replace: true });
  }, [askedLogs, usable, setQuery]);

  const update = () => {
    const service = catalog.find((s) => s.id === instance.serviceId);
    if (service && asksOnUpdate(instance, catalog)) {
      setPanel({ mode: "update", instance, service });
    } else {
      void runServiceUpdate(instance, t);
    }
  };

  // One that has another instance, or can do without, only has to let it go.
  const needed = instance.plugins.filter((id) =>
    house.integrations
      .find((i) => i.id === id)
      ?.sources?.some(
        (s) => !s.optional && s.instances.length === 1 && s.instances[0] === instance.id,
      ),
  );
  const named = (ids: string[]) =>
    listNames(
      ids.map((id) => nameOf(id, house.entries)),
      t,
    );
  const cutOff = cutOffBy(instance, house);
  const owner = ownerOf(instance, house.entries);
  const access = deviceAccessOf(instance, house);
  const signedInTo = instance.provides.some((c) =>
    house.capabilities[c]?.fields.some((f) => f.secret),
  );
  const failed = !busy && (steps?.some((s) => s.status === "failed") ?? false);

  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-center gap-3 mb-4">
        <div className="w-11 h-11 bg-border-light rounded-md flex items-center justify-center shrink-0">
          <PluginIcon
            name={instance.icon}
            size={22}
            strokeWidth={1.5}
            className="text-text-secondary"
          />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-title font-semibold text-text truncate">{instance.name}</h1>
          <div className="flex flex-wrap items-center gap-x-2.5">
            <ServiceStateLabel state={state} />
            <span className="text-caption text-text-tertiary">
              {t("services.versionOf", { version: instance.upstreamVersion })}
            </span>
          </div>
          {!instance.inCatalog && catalog.length > 0 && (
            <p className="text-caption text-text-tertiary">{t("services.notInCatalog")}</p>
          )}
        </div>
        {free && (
          <div className="flex flex-wrap gap-2 w-full sm:w-auto">
            {instance.hasUi && state === "running" && (
              <HeaderButton
                icon={ExternalLink}
                label={t("services.action.openUi")}
                loading={running === "open"}
                onClick={() => void openUi()}
              />
            )}
            {on && (
              <>
                <HeaderButton
                  icon={RotateCw}
                  label={t("services.action.restart")}
                  loading={running === "restart"}
                  onClick={() => void act("restart")}
                />
                <HeaderButton
                  icon={Square}
                  label={t("services.action.stop")}
                  loading={running === "stop"}
                  onClick={() => (cutOff.length > 0 ? setStopping(true) : void act("stop"))}
                />
              </>
            )}
            {state === "stopped" && instance.pendingUpdate === null && (
              <HeaderButton
                primary
                icon={Play}
                label={t("services.action.start")}
                loading={running === "start"}
                onClick={() => void act("start")}
              />
            )}
          </div>
        )}
      </header>
      {(error ?? refused) && <Refusal>{error ?? refused}</Refusal>}
      {availability && !usable && (
        <Notice kind="info" title={t(`services.unavailable.${availability.reason}`)} />
      )}
      {steps && (busy || (failed && !instance.undone)) ? (
        <section className="card p-4">
          <OperationSteps steps={steps} />
        </section>
      ) : (
        <UndoneNotice service={instance} />
      )}
      {free && (
        <ServiceBanner
          instance={instance}
          onEdit={edit}
          onUpdate={update}
          onShowLogs={() => logs.current?.scrollIntoView({ behavior: "smooth" })}
        />
      )}

      <Linked instance={instance} house={house} />
      {access?.open && usable && (
        <section className="card p-4">
          <h2 className="text-body font-semibold text-text">{t("connections.access.title")}</h2>
          <p className="text-caption text-text-tertiary mb-1">{t("connections.access.text")}</p>
          <DeviceAccess service={instance} house={house} />
        </section>
      )}

      {usable && (
        <section ref={logs} className="card p-4">
          <ServiceLogs instance={instance} />
        </section>
      )}
      {owner ? (
        <p className="px-1 text-small text-text-secondary">
          {t("connections.service.settingsIn")}{" "}
          <Links links={[{ to: integrationPath(owner), name: nameOf(owner, house.entries) }]} />
        </p>
      ) : (
        <Settings instance={instance} onEdit={free ? edit : undefined} />
      )}
      {signedInTo && usable && <Credentials id={instance.id} />}
      {free && (
        <button
          type="button"
          className="card w-full px-4 py-3.5 flex items-center gap-3 text-left cursor-pointer hover:bg-border-light/50"
          onClick={() => setUninstalling(true)}
        >
          <Trash2 size={16} strokeWidth={1.5} className="text-text-secondary shrink-0" />
          <span className="flex-1 text-body font-semibold text-text">
            {t("services.uninstallIt")}
          </span>
          <ChevronRight size={16} strokeWidth={1.5} className="text-text-tertiary shrink-0" />
        </button>
      )}
      {panel && <ServicePanel target={panel} onClose={() => setPanel(null)} />}
      {stopping && (
        <StopDialog
          name={instance.name}
          users={{ names: listNames(cutOff, t), count: cutOff.length }}
          onClose={() => setStopping(false)}
          onStop={() => void act("stop")}
        />
      )}
      {uninstalling &&
        (instance.plugins.length > 0 ? (
          <Dialog
            title={t("services.uninstall.title", { name: instance.name })}
            onClose={() => setUninstalling(false)}
          >
            <p className="text-body text-text">
              {needed.length > 0
                ? t("connections.service.needed", {
                    count: needed.length,
                    service: instance.name,
                    names: named(needed),
                  })
                : t("connections.service.used", {
                    service: instance.name,
                    names: named(instance.plugins),
                  })}
            </p>
            <p className="mt-3 text-small">
              <Links
                links={instance.plugins.map((id) => ({
                  to: integrationPath(id),
                  name: nameOf(id, house.entries),
                }))}
              />
            </p>
          </Dialog>
        ) : (
          <UninstallDialog instance={instance} onClose={() => setUninstalling(false)} />
        ))}
    </div>
  );
}

/** Rarely looked at once it runs: folded, with the first one as a reminder. */
function Settings({ instance, onEdit }: { instance: ServiceInstanceView; onEdit?: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { inputs } = instance.form;
  const first = inputs.find((input) => instance.inputs[input.key]);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className="card">
      <div className="flex items-center gap-2 pr-4">
        <button
          type="button"
          aria-expanded={open}
          className="min-w-0 flex-1 flex items-center gap-3 px-4 py-3.5 text-left cursor-pointer"
          onClick={() => setOpen(!open)}
        >
          <Chevron size={16} strokeWidth={1.5} className="text-text-secondary shrink-0" />
          <span className="text-body font-semibold text-text">{t("services.settings")}</span>
          {!open && first && (
            <span className="min-w-0 truncate text-caption text-text-tertiary">
              {localized(first.label)}, {shownInput(first, instance.inputs[first.key], t)}
            </span>
          )}
        </button>
        {onEdit && (
          <button
            type="button"
            className={`${btnSecondary} inline-flex items-center gap-1.5 shrink-0`}
            onClick={onEdit}
          >
            <Pencil size={14} strokeWidth={1.5} />
            {t("services.action.edit")}
          </button>
        )}
      </div>
      {open && (
        <dl className="px-4 pb-2 divide-y divide-border-light">
          {inputs.map((input) => (
            <Line
              key={input.key}
              label={localized(input.label)}
              value={shownInput(input, instance.inputs[input.key], t)}
            />
          ))}
        </dl>
      )}
    </section>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-2 text-small">
      <dt className="text-text-tertiary shrink-0">{label}</dt>
      <dd className="text-text text-right break-words min-w-0">{value}</dd>
    </div>
  );
}

function HeaderButton({
  icon: Icon,
  label,
  loading,
  onClick,
  primary,
}: {
  icon: LucideIcon;
  label: string;
  loading: boolean;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      className={`${
        primary ? `${btnPrimary} w-full sm:w-auto` : `${btnSecondary} flex-1 sm:flex-none`
      } inline-flex items-center justify-center gap-1.5`}
      disabled={loading}
      onClick={onClick}
    >
      {loading ? (
        <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
      ) : (
        <Icon size={14} strokeWidth={1.5} />
      )}
      {label}
    </button>
  );
}

/** Who uses it, and what it relies on. */
function Linked({ instance, house }: { instance: ServiceInstanceView; house: ConnectionsHouse }) {
  const { t } = useTranslation();
  const { instances, externals, entries } = house;
  const service = (i: ServiceInstanceView) => ({ to: servicePath(i.id), name: i.name });
  const users = [
    ...instance.plugins.map((id) => ({ to: integrationPath(id), name: nameOf(id, entries) })),
    ...instances.filter((i) => instance.usedBy.includes(i.id)).map(service),
  ];
  const sources = Object.entries(instance.requires).flatMap(([capability, providerId]) => {
    const provider = instances.find((i) => i.id === providerId);
    if (provider) return [service(provider)];
    const external = externals.find(
      (e) => e.capability === capability && e.instances.includes(instance.id),
    );
    return external
      ? [{ to: externalPath(external.key), name: capabilityName(capability, house) }]
      : [];
  });
  return (
    <dl className="card px-4 divide-y divide-border-light">
      <Fact label={t("connections.usedBy")}>
        {users.length > 0 ? <Links links={users} /> : t("connections.unused")}
      </Fact>
      {sources.length > 0 && (
        <Fact label={t("connections.reliesOn")}>
          <Links links={sources} />
        </Fact>
      )}
    </dl>
  );
}
