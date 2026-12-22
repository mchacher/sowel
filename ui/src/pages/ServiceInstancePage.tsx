import "../i18n/services";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Pencil,
  Play,
  Plug,
  RotateCw,
  Square,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { IntegrationInfo, ServiceInputDef, ServiceInstanceView } from "../types";
import { getIntegrations, revealServiceSecrets, updateService } from "../api";
import { useServices } from "../store/useServices";
import { useWebSocket } from "../store/useWebSocket";
import { newQuestions } from "../lib/service-form";
import { localized } from "../lib/service-text";
import { PluginIcon } from "../components/plugins/PluginIcon";
import { btnPrimary, btnSecondary, Refusal } from "../components/shared-access/ui";
import {
  Notice,
  OperationSteps,
  ServiceStateLabel,
  ToneLabel,
} from "../components/services/ServiceBits";
import { ServiceBanner } from "../components/services/ServiceBanner";
import { ServiceLogs } from "../components/services/ServiceLogs";
import { ServicePanel, type ServicePanelTarget } from "../components/services/ServicePanel";
import { UninstallDialog } from "../components/services/UninstallDialog";
import { useServiceActions } from "../components/services/useServiceActions";

/** Spec 238 — everything about one service, on one page. */
export function ServiceInstancePage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { instances, loaded, error, refresh, loadCatalog } = useServices();
  const instance = instances.find((i) => i.id === id);
  const navigate = useNavigate();

  useEffect(() => {
    void refresh();
    void loadCatalog();
  }, [refresh, loadCatalog]);

  // Uninstalled while it is shown, here or from another screen.
  const seen = useRef(false);
  useEffect(() => {
    if (instance) seen.current = true;
    else if (seen.current) navigate("/services", { replace: true });
  }, [instance, navigate]);

  return (
    <div className="p-4 sm:p-6">
      <div className="max-w-[860px]">
        <Link
          to="/services"
          className="inline-flex items-center gap-1 mb-3 text-small text-primary hover:underline"
        >
          <ChevronLeft size={14} strokeWidth={1.5} />
          {t("services.title")}
        </Link>
        {instance ? (
          <InstanceBody key={instance.id} instance={instance} />
        ) : loaded ? (
          <Notice kind="info" title={error ?? t("services.error.unknown_instance")} />
        ) : (
          <Loader2 size={20} className="animate-spin text-text-tertiary" />
        )}
      </div>
    </div>
  );
}

function InstanceBody({ instance }: { instance: ServiceInstanceView }) {
  const { t } = useTranslation();
  const availability = useServices((s) => s.availability);
  const catalog = useServices((s) => s.catalog);
  const steps = useServices((s) => s.progress[instance.id]);
  const { running, error, act, run, openUi } = useServiceActions(instance.id);
  const [panel, setPanel] = useState<ServicePanelTarget | null>(null);
  const [uninstalling, setUninstalling] = useState(false);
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

  const update = () => {
    const service = catalog.find((s) => s.id === instance.serviceId);
    const asks = service && newQuestions(service, instance);
    if (service && asks && asks.inputs.length + asks.requires.length > 0) {
      setPanel({ mode: "update", instance, service });
    } else {
      void run("update", () => updateService(instance.id));
    }
  };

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
                primary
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
                  onClick={() => void act("stop")}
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
      {error && <Refusal>{error}</Refusal>}
      {availability && !usable && (
        <Notice kind="info" title={t(`services.unavailable.${availability.reason}`)} />
      )}
      {(busy || failed) && steps && (
        <section className="card p-4">
          <OperationSteps steps={steps} />
        </section>
      )}
      {free && (
        <ServiceBanner
          instance={instance}
          onEdit={edit}
          onUpdate={update}
          onShowLogs={() => logs.current?.scrollIntoView({ behavior: "smooth" })}
        />
      )}

      <Linked instance={instance} />
      {instance.provides.includes("mqtt-broker") && usable && <Credentials id={instance.id} />}

      {usable && (
        <section ref={logs} className="card p-4">
          <ServiceLogs instance={instance} />
        </section>
      )}
      <Settings instance={instance} onEdit={free ? edit : undefined} />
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
      {uninstalling && (
        <UninstallDialog instance={instance} onClose={() => setUninstalling(false)} />
      )}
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
              {localized(first.label)}, {shown(first, instance.inputs[first.key], t)}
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
              value={shown(input, instance.inputs[input.key], t)}
            />
          ))}
        </dl>
      )}
    </section>
  );
}

/** What an input is set to, as a sentence reads it. */
function shown(
  input: ServiceInputDef,
  value: ServiceInstanceView["inputs"][string] | undefined,
  t: (key: string) => string,
): string {
  if (input.type === "toggle") return t(value === true ? "common.yes" : "common.no");
  const text = String(value ?? "");
  const option = input.options?.find((o) => o.value === text);
  if (option) return localized(option.label);
  // As the picker names it (src/services/serial-devices.ts).
  if (input.type === "serial") {
    return text
      .replace("/dev/serial/by-id/", "")
      .replace(/^usb-/, "")
      .replace(/-if\d+(-port\d+)?$/, "")
      .replaceAll("_", " ");
  }
  return text;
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

/** What it takes from other services, and who takes something from it. */
function Linked({ instance }: { instance: ServiceInstanceView }) {
  const { t } = useTranslation();
  const instances = useServices((s) => s.instances);
  const statuses = useWebSocket((s) => s.integrationStatuses);
  const [integrations, setIntegrations] = useState<IntegrationInfo[]>([]);
  const wired = instance.plugins.length > 0;
  useEffect(() => {
    if (!wired) return;
    let cancelled = false;
    getIntegrations()
      .then((list) => !cancelled && setIntegrations(list))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [wired, statuses, instance.state]);

  const sources = Object.entries(instance.requires);
  const users = instances.filter((i) => instance.usedBy.includes(i.id));
  if (sources.length + users.length + instance.plugins.length === 0) return null;

  const service = (other: ServiceInstanceView, text: string) => (
    <LinkedRow
      key={other.id}
      to={`/services/${other.id}`}
      icon={<PluginIcon name={other.icon} size={16} strokeWidth={1.5} />}
      name={other.name}
      text={text}
      state={<ServiceStateLabel state={other.state} />}
    />
  );
  return (
    <section className="card px-4 py-1" aria-label={t("services.linked.title")}>
      <ul className="divide-y divide-border-light">
        {sources.map(([capability, providerId]) => {
          const provider = instances.find((i) => i.id === providerId);
          const label = t(`services.capability.${capability}`);
          return provider ? (
            service(provider, label)
          ) : (
            <LinkedRow
              key={capability}
              icon={<Plug size={16} strokeWidth={1.5} />}
              name={label}
              text={t("services.linked.external")}
            />
          );
        })}
        {users.map((user) => service(user, t("services.linked.usesIt")))}
        {instance.plugins.map((pluginId) => {
          const plugin = integrations.find((i) => i.id === pluginId);
          const connected = plugin?.status === "connected";
          return (
            <LinkedRow
              key={pluginId}
              to={`/integrations?open=${encodeURIComponent(pluginId)}`}
              icon={<Plug size={16} strokeWidth={1.5} />}
              name={t("services.linked.plugin", { name: plugin?.name ?? pluginId })}
              text={
                plugin
                  ? t("services.linked.devices", { count: plugin.deviceCount })
                  : t("services.linked.filled")
              }
              state={
                plugin && (
                  <ToneLabel tone={connected ? "ok" : "off"}>
                    {t(connected ? "status.connected" : "status.disconnected")}
                  </ToneLabel>
                )
              }
            />
          );
        })}
      </ul>
    </section>
  );
}

function LinkedRow({
  to,
  icon,
  name,
  text,
  state,
}: {
  to?: string;
  icon: React.ReactNode;
  name: string;
  text: string;
  state?: React.ReactNode;
}) {
  const body = (
    <>
      <span className="text-text-secondary shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-small font-medium text-text truncate">{name}</span>
        <span className="block text-caption text-text-tertiary">{text}</span>
      </span>
      {state}
      {to && <ChevronRight size={16} strokeWidth={1.5} className="text-text-tertiary shrink-0" />}
    </>
  );
  const layout = "flex items-center gap-3 py-2.5";
  return (
    <li>
      {to ? (
        <Link to={to} className={`${layout} hover:bg-border-light/50 rounded-sm`}>
          {body}
        </Link>
      ) : (
        <div className={layout}>{body}</div>
      )}
    </li>
  );
}

/** The users Sowel made on a broker, for a device to sign in with (FR19). */
function Credentials({ id }: { id: string }) {
  const { t } = useTranslation();
  const [secrets, setSecrets] = useState<Record<string, string> | null>(null);
  const { running, error, run } = useServiceActions(id);
  return (
    <section className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-body font-semibold text-text">{t("services.credentials.title")}</h2>
          <p className="text-caption text-text-tertiary">{t("services.credentials.hint")}</p>
        </div>
        <button
          type="button"
          className={btnSecondary}
          disabled={running !== null}
          onClick={() =>
            secrets
              ? setSecrets(null)
              : void run("reveal", async () => setSecrets(await revealServiceSecrets(id)))
          }
        >
          {t(secrets ? "services.credentials.hide" : "services.credentials.show")}
        </button>
      </div>
      {error && <Refusal>{error}</Refusal>}
      {secrets && (
        <dl className="mt-2 divide-y divide-border-light">
          {Object.entries(secrets).map(([user, password]) => (
            <div key={user} className="flex justify-between gap-4 py-2 text-caption font-mono">
              <dt className="text-text-secondary">{user}</dt>
              <dd className="text-text break-all text-right">{password}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
