import "../i18n/services";
import "../i18n/connections";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronRight, CircleArrowUp, Plus } from "lucide-react";
import type {
  IntegrationInfo,
  IntegrationSource,
  ServiceCatalogItem,
  ServiceInstanceView,
} from "../types";
import { disablePlugin, enablePlugin, refreshIntegration, restartIntegration } from "../api";
import { startSetup } from "../api/connections";
import { providersOf } from "../lib/service-form";
import { localized, serviceTone, shownInput } from "../lib/service-text";
import { releaseNotesUrl } from "../lib/package-updates";
import { useServices } from "../store/useServices";
import { refreshPluginUpdateCount } from "../components/layout/usePluginUpdates";
import { PersonalBadge } from "../components/plugins/PersonalConfirm";
import { PluginIcon } from "../components/plugins/PluginIcon";
import { usePackageUpdate } from "../components/plugins/usePackageUpdate";
import { btnLink, Notice, OperationSteps, ToneLabel } from "../components/services/ServiceBits";
import {
  btnAdd,
  btnDanger,
  btnPrimary,
  btnSecondary,
  Dialog,
  Refusal,
} from "../components/shared-access/ui";
import { AddDevicePanel } from "../components/connections/AddDevicePanel";
import { Fact, SubPage } from "../components/connections/bits";
import { entryOf, ownerOf, type Entry, type Field } from "../components/connections/catalog";
import {
  ChangeSourceDialog,
  RemoveDialog,
  SettingsDialog,
} from "../components/connections/ConnectionDialogs";
import { UndoneNotice } from "../components/services/UndoneNotice";
import { SourceValues } from "../components/connections/DeviceAccess";
import { InstallFailure } from "../components/connections/InstallFailure";
import { faultOf, faultTone, type Fault } from "../components/connections/faults";
import { keepMoved, readMoved, signatureOf, type Moved } from "../components/connections/moved";
import { currentChoices, sourceOf } from "../components/connections/needs";
import {
  addPath,
  CATALOGUE,
  CONNECTIONS,
  externalPath,
  servicePath,
} from "../components/connections/paths";
import { ServiceTrouble } from "../components/connections/ServiceTrouble";
import { SetupProgress } from "../components/connections/SetupProgress";
import { capabilityName, faultText, listNames, nameOf } from "../components/connections/texts";
import { reloadHouse } from "../components/connections/house-store";
import { useIntegrationActions } from "../components/connections/useIntegrationActions";
import { useHouse, type ConnectionsHouse } from "../components/connections/useHouse";

/** Spec 243 — one integration: how it is doing, its settings, its services. */
export function ConnectionPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const { house, error } = useHouse();
  // Kept here: the integration leaves the list before its services are removed.
  const [removing, setRemoving] = useState<{ integration: IntegrationInfo; entry: Entry } | null>(
    null,
  );
  const integration = house?.integrations.find((i) => i.id === id);
  const known = house?.entries.find((e) => e.id === id);
  // A package the lists do not carry still has its page.
  const entry =
    known ??
    (integration &&
      entryOf(
        { ...integration, version: integration.pluginVersion ?? "", type: "integration" },
        i18n.language?.split("-")[0] ?? "en",
      ));
  return (
    <SubPage
      back={{ to: CONNECTIONS, label: t("connections.title") }}
      ready={house !== null}
      error={error}
    >
      {house && integration && entry ? (
        <Body
          key={id}
          integration={integration}
          entry={entry}
          house={house}
          onRemove={() => setRemoving({ integration, entry })}
        />
      ) : (
        !removing && (
          <Notice
            kind="info"
            title={t("connections.page.notInstalled")}
            actions={
              <Link to={known ? addPath(id) : CATALOGUE} className={btnSecondary}>
                {known
                  ? t("connections.setup.title", { name: known.name })
                  : t("connections.catalogue.title")}
              </Link>
            }
          />
        )
      )}
      {house && removing && (
        <RemoveDialog
          {...removing}
          instances={house.instances}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            keepMoved(id, null);
            refreshPluginUpdateCount();
            navigate(CONNECTIONS);
          }}
        />
      )}
    </SubPage>
  );
}

function Body({
  integration,
  entry,
  house,
  onRemove,
}: {
  integration: IntegrationInfo;
  entry: Entry;
  house: ConnectionsHouse;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const { id, deviceCount, offlineDeviceCount, sources = [] } = integration;
  const [editing, setEditing] = useState(false);
  const [changing, setChanging] = useState<string | null>(null);
  const [moved, setMovedState] = useState(() => readMoved(id));
  const setMoved = (next: Moved | null) => {
    keepMoved(id, next);
    setMovedState(next);
  };
  const [adding, setAdding] = useState<{
    capability: string;
    service: ServiceCatalogItem;
  } | null>(null);
  /** The service about to be set aside, and those that stay. */
  const [leaving, setLeaving] = useState<{
    capability: string;
    service: ServiceInstanceView;
    left: string[];
  } | null>(null);
  const [placing, setPlacing] = useState(false);
  const { running, error, act, signIn, clearError } = useIntegrationActions(id, house.entries);
  const update = usePackageUpdate(id, {
    onUpdated: () => {
      void reloadHouse();
      refreshPluginUpdateCount();
    },
  });

  const fault = faultOf(integration, house);
  const news =
    integration.latestVersion &&
    releaseNotesUrl(
      house.packages.find((p) => p.manifest.id === id)?.manifest.repo,
      integration.latestVersion,
    );
  const { setup } = house;
  const mine = setup?.integrationId === id && setup.status !== "done" ? setup : null;
  const sourceNow = (capability: string) =>
    signatureOf(currentChoices(integration, house)[capability]);
  const personal = entry.tier === "personal";
  // The service it alone uses is set from here.
  const own = house.instances.filter((i) => ownerOf(i, house.entries) === id);
  const filled = new Set(sources.flatMap((s) => s.settings));
  const fields = entry.fields.filter((f) => !filled.has(f.key));

  // One that does not run could not bring a device in.
  const canAdd =
    ["pairing", "push", "account"].includes(entry.kind) &&
    integration.status === "connected" &&
    fault?.kind !== "own" &&
    fault?.kind !== "shared";

  /** These instances, and no other: one more, or one less. */
  const use = (capability: string, instanceIds: string[]) =>
    act("use", async () => {
      const kept = integration.sources?.find((s) => s.capability === capability)?.instances ?? [];
      // One more has to go through the same sources as the integration.
      const shared = house.instances
        .filter((i) => instanceIds.includes(i.id) && !kept.includes(i.id))
        .flatMap((i) => Object.keys(i.requires));
      const now = Object.entries(currentChoices(integration, house)).filter(([c]) =>
        shared.includes(c),
      );
      const setup = await startSetup(id, {
        sources: {
          ...Object.fromEntries(now.map(([c, choice]) => [c, sourceOf(choice)])),
          [capability]: { kind: "instance", instanceIds },
        },
      });
      useServices.setState({ setup });
    });
  const action = (name: string, call: () => Promise<unknown>) => (
    <button
      type="button"
      className={btnSecondary}
      disabled={running !== null}
      onClick={() => void act(name, call)}
    >
      {t(running === name ? `connections.action.${name}Busy` : `connections.action.${name}`)}
    </button>
  );

  return (
    <>
      <header className="flex items-start gap-3 mb-5">
        <PluginIcon
          name={entry.icon}
          size={24}
          strokeWidth={1.5}
          className="text-text-secondary shrink-0 mt-0.5"
        />
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-center gap-2 text-title font-semibold text-text break-words">
            {entry.name}
            {personal && <PersonalBadge />}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3">
            <State fault={fault} house={house} updating={update.updating} />
            {deviceCount > 0 && (
              <Link
                to={`/devices?tab=${encodeURIComponent(id)}`}
                className="text-caption text-primary hover:underline"
              >
                {t("connections.devices", { count: deviceCount })}
                {offlineDeviceCount > 0 &&
                  `, ${t("connections.offline", { count: offlineDeviceCount })}`}
              </Link>
            )}
            {integration.pluginVersion && (
              <span className="text-caption text-text-tertiary">
                {t("connections.version", { version: integration.pluginVersion })}
              </span>
            )}
          </div>
        </div>
        {canAdd && deviceCount > 0 && (
          <button
            type="button"
            className={`${btnAdd} hidden sm:inline-flex h-9 px-4 shrink-0`}
            onClick={() => setPlacing(true)}
          >
            <Plus size={16} strokeWidth={2} />
            {t("connections.addDevice.action")}
          </button>
        )}
      </header>
      {canAdd && deviceCount > 0 && (
        <button
          type="button"
          className={`${btnAdd} sm:hidden w-full h-10 mb-5`}
          onClick={() => setPlacing(true)}
        >
          <Plus size={16} strokeWidth={2} />
          {t("connections.addDevice.action")}
        </button>
      )}

      <div className="space-y-3 mb-6 empty:hidden">
        <SignedIn name={entry.name} connected={integration.status === "connected"} />
        {error && <Refusal>{error}</Refusal>}
        {mine && <SetupProgress job={mine} house={house} />}
        {!adding && (
          <InstallFailure
            services={sources.flatMap((s) => providersOf(s.capability, house.services))}
          />
        )}
        {!mine && own.map((s) => <Operation key={s.id} service={s} />)}
        {fault && (
          <FaultNotice
            fault={fault}
            integration={integration}
            entry={entry}
            house={house}
            busy={running}
            onAct={act}
            onSignIn={signIn}
            onEdit={fields.length + own.length > 0 ? () => setEditing(true) : undefined}
          />
        )}
        {/* A change that failed, or is not over, moved nothing. */}
        {moved && !mine && sourceNow(moved.capability) !== moved.from && (
          <Notice
            kind="info"
            title={t("connections.moved.title", {
              names: listNames(
                moved.integrations.map((i) => nameOf(i, house.entries)),
                t,
              ),
            })}
            actions={
              <button type="button" className={btnSecondary} onClick={() => setMoved(null)}>
                {t("common.close")}
              </button>
            }
          >
            {t("connections.moved.text")}
            <Values integration={integration} capability={moved.capability} house={house} />
          </Notice>
        )}
        {integration.latestVersion && fault?.kind !== "installing" && (
          <Notice
            kind={update.error ? "warn" : "info"}
            icon={update.error ? undefined : CircleArrowUp}
            title={
              update.error
                ? t("connections.update.failed", { version: integration.pluginVersion })
                : t("connections.update.title", { version: integration.latestVersion })
            }
            actions={
              <>
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={update.updating}
                  onClick={() => {
                    clearError();
                    void update.update();
                  }}
                >
                  {t(
                    update.updating
                      ? "connections.update.busy"
                      : update.error
                        ? "common.retry"
                        : "connections.update.action",
                  )}
                </button>
                {news && (
                  <a href={news} target="_blank" rel="noopener noreferrer" className={btnLink}>
                    {t("services.action.changelog")}
                  </a>
                )}
              </>
            }
          >
            {update.error ?? t("connections.update.text")}
          </Notice>
        )}
      </div>

      <div className="space-y-6">
        {!fault && deviceCount === 0 && entry.kind !== "none" && (
          <section className="card px-5 py-5">
            <h2 className="text-body font-semibold text-text">{t("connections.noDevice.title")}</h2>
            <p className="text-small text-text-secondary mt-1">{t("connections.noDevice.text")}</p>
            {canAdd && (
              <button
                type="button"
                className={`${btnAdd} h-10 sm:h-9 px-4 mt-3`}
                onClick={() => setPlacing(true)}
              >
                <Plus size={16} strokeWidth={2} />
                {t("connections.addDevice.action")}
              </button>
            )}
          </section>
        )}
        {fields.length + own.length > 0 && (
          <Settings
            integration={integration}
            fields={fields}
            own={own}
            onEdit={fault?.kind === "installing" ? undefined : () => setEditing(true)}
          />
        )}
        {sources.length > 0 && (
          <section>
            <h2 className="text-lead font-semibold text-text mb-2">
              {t("connections.page.services")}
            </h2>
            <ul className="card divide-y divide-border-light">
              {sources.map((source) => (
                <SourceRow
                  key={source.capability}
                  source={source}
                  house={house}
                  locked={setup?.status === "running"}
                  onChange={() => setChanging(source.capability)}
                  onAdd={(service) => setAdding({ capability: source.capability, service })}
                  onUse={(ids) => void use(source.capability, ids)}
                  onLeave={(service, left) =>
                    setLeaving({ capability: source.capability, service, left })
                  }
                />
              ))}
            </ul>
          </section>
        )}
        <section className="flex flex-wrap gap-3">
          {integration.enabled !== false && (
            <>
              {integration.polling && action("refresh", () => refreshIntegration(id))}
              {integration.configured && action("restart", () => restartIntegration(id))}
              {integration.supportsOAuth && fault?.kind !== "auth" && integration.configured && (
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={running !== null}
                  onClick={() => void signIn()}
                >
                  {t("connections.signIn.change")}
                </button>
              )}
              {action("pause", () => disablePlugin(id))}
            </>
          )}
          <button
            type="button"
            className={btnDanger}
            disabled={running !== null || mine?.status === "running"}
            onClick={onRemove}
          >
            {t("connections.remove.action")}
          </button>
        </section>
      </div>

      {update.dialog}
      {editing && (
        <SettingsDialog
          integration={integration}
          entry={entry}
          fields={fields}
          own={own}
          onClose={() => setEditing(false)}
        />
      )}
      {leaving && (
        <Dialog
          title={t("connections.leave.title", { name: leaving.service.name })}
          onClose={() => setLeaving(null)}
        >
          <p className="text-body text-text">
            {t("connections.leave.text", { name: leaving.service.name, integration: entry.name })}
          </p>
          <p className="text-small text-text-secondary mt-2">{t("connections.leave.back")}</p>
          <div className="flex justify-end gap-3 pt-4">
            <button type="button" className={btnSecondary} onClick={() => setLeaving(null)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className={btnPrimary}
              onClick={() => {
                setLeaving(null);
                void use(leaving.capability, leaving.left);
              }}
            >
              {t("connections.need.stopUsing")}
            </button>
          </div>
        </Dialog>
      )}
      {changing && (
        <ChangeSourceDialog
          integration={integration}
          entry={entry}
          capability={changing}
          house={house}
          onClose={() => setChanging(null)}
          onStarted={(ids) => {
            // Devices that send by themselves still send where they used to.
            const push = ids.filter(
              (i) =>
                house.entries.find((e) => e.id === i)?.kind === "push" &&
                house.integrations.some((known) => known.id === i && known.deviceCount > 0),
            );
            // Told on the page of each of them, whichever page it was done from.
            for (const other of push.filter((i) => i !== id)) {
              const it = house.integrations.find((known) => known.id === other)!;
              const from = signatureOf(currentChoices(it, house)[changing]);
              keepMoved(other, { capability: changing, integrations: [other], from });
            }
            setMoved(
              push.length > 0
                ? { capability: changing, integrations: push, from: sourceNow(changing) }
                : null,
            );
          }}
        />
      )}
      {placing && (
        <AddDevicePanel
          integration={integration}
          entry={entry}
          house={house}
          onClose={() => setPlacing(false)}
        />
      )}
      {adding && (
        <ChangeSourceDialog
          integration={integration}
          entry={entry}
          capability={adding.capability}
          adding={adding.service}
          house={house}
          onClose={() => setAdding(null)}
          onStarted={() => void reloadHouse()}
        />
      )}
    </>
  );
}

/**
 * A change being made to a service of this integration, or one it did not take:
 * Sowel then puts the former settings back, which nothing else would tell.
 */
function Operation({ service }: { service: ServiceInstanceView }) {
  const steps = useServices((s) => s.progress[service.id]);
  const failed = steps?.some((s) => s.status === "failed") === true;
  if (!steps || !(service.busy || (failed && !service.undone))) {
    return <UndoneNotice service={service} />;
  }
  return (
    <section className="card p-4">
      <OperationSteps steps={steps} />
    </section>
  );
}

function State({
  fault,
  house,
  updating,
}: {
  fault: Fault | null;
  house: ConnectionsHouse;
  updating: boolean;
}) {
  const { t } = useTranslation();
  if (updating) return <ToneLabel tone="wait">{t("connections.update.busy")}</ToneLabel>;
  if (!fault) return <ToneLabel tone="ok">{t("status.connected")}</ToneLabel>;
  return <ToneLabel tone={faultTone(fault)}>{faultText(fault, house, t)}</ToneLabel>;
}

/** Back from the maker's site (spec 212), told once. */
function SignedIn({ name, connected }: { name: string; connected: boolean }) {
  const { t } = useTranslation();
  const [query, setQuery] = useSearchParams();
  const error = query.get("oauth_error");
  if (!error && !query.has("oauth_success")) return null;
  const close = (
    <button type="button" className={btnSecondary} onClick={() => setQuery({}, { replace: true })}>
      {t("common.close")}
    </button>
  );
  return error ? (
    <Notice kind="error" title={t("connections.signIn.failed")} actions={close}>
      {error}
    </Notice>
  ) : (
    <Notice kind="info" title={t("connections.signIn.done", { name })} actions={close}>
      {!connected && t("connections.signIn.wait")}
    </Notice>
  );
}

/** What is wrong, and the button that settles it (FR8). */
function FaultNotice({
  fault,
  integration,
  entry,
  house,
  busy,
  onAct,
  onSignIn,
  onEdit,
}: {
  fault: Fault;
  integration: IntegrationInfo;
  entry: Entry;
  house: ConnectionsHouse;
  busy: string | null;
  onAct: (name: string, call: () => Promise<unknown>) => Promise<void>;
  onSignIn: () => Promise<void>;
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  const { id, statusDetail } = integration;
  const { name } = entry;
  const service =
    (fault.kind === "own" || fault.kind === "shared") &&
    house.instances.find((i) => i.id === fault.issue.instanceId);
  const button = (label: string, onClick: () => void) => (
    <button type="button" className={btnSecondary} disabled={busy !== null} onClick={onClick}>
      {t(label)}
    </button>
  );
  const link = (to: string, label: ReactNode) => (
    <Link to={to} className={btnSecondary}>
      {label}
    </Link>
  );
  // Its address is not among the settings: it is changed on its own page.
  const elsewhere = [
    ...new Set((integration.sources ?? []).flatMap((s) => (s.external ? [s.external] : []))),
  ].filter((key) => house.externals.some((e) => e.key === key));
  const retry = button(
    busy === "retry" ? "connections.action.retryBusy" : "common.retry",
    () => void onAct("retry", () => restartIntegration(id)),
  );
  switch (fault.kind) {
    // Its progress is shown above.
    case "installing":
      return null;
    case "own":
      return service ? <ServiceTrouble service={service} onEdit={onEdit ?? (() => {})} /> : null;
    case "shared":
      return (
        <Notice
          kind="warn"
          title={t("connections.page.shared", { name: fault.issue.name })}
          actions={
            service &&
            link(servicePath(service.id), t("connections.page.see", { name: service.name }))
          }
        >
          {t("connections.page.sharedText", { name })}
        </Notice>
      );
    case "missing":
      return (
        <Notice
          kind="warn"
          title={`${faultText(fault, house, t)}.`}
          actions={link(addPath(id), t("connections.page.finish"))}
        >
          {t("connections.page.missingText", { name })}
        </Notice>
      );
    case "unfinished":
      return (
        <Notice
          kind="warn"
          title={t("connections.page.unfinished")}
          actions={link(addPath(id), t("connections.page.finish"))}
        />
      );
    case "auth":
      return (
        <Notice
          kind="warn"
          title={t(fault.again ? "connections.signIn.again" : "connections.signIn.first", {
            account: entry.account ?? name,
          })}
          actions={
            <>
              {button(
                fault.again ? "connections.action.signInAgain" : "connections.signIn.action",
                () => void onSignIn(),
              )}
              {onEdit && button("connections.settings.see", onEdit)}
            </>
          }
        >
          {statusDetail}
        </Notice>
      );
    case "down":
      return (
        <Notice
          kind="warn"
          title={t("connections.page.down", { name })}
          actions={
            <>
              {retry}
              {elsewhere.map((key) => (
                <Link key={key} to={externalPath(key)} className={btnLink}>
                  {t("connections.external.see")}
                </Link>
              ))}
              {onEdit && button("connections.settings.see", onEdit)}
              <Link to={`/logs?module=${encodeURIComponent(`plugin:${id}`)}`} className={btnLink}>
                {t("connections.page.logs")}
              </Link>
            </>
          }
        >
          {statusDetail ?? t("connections.page.downText")}
        </Notice>
      );
    case "silent":
      return (
        <Notice kind="warn" title={`${faultText(fault, house, t)}.`} actions={retry}>
          {t("connections.page.silentText")}
        </Notice>
      );
    case "paused":
      return (
        <Notice
          kind="info"
          title={t("connections.page.paused")}
          actions={button(
            "connections.action.resume",
            () => void onAct("resume", () => enablePlugin(id)),
          )}
        >
          {t("connections.page.pausedText")}
        </Notice>
      );
  }
}

/** Where the devices are to send, as it is now. */
function Values({
  integration,
  capability,
  house,
}: {
  integration: IntegrationInfo;
  capability: string;
  house: ConnectionsHouse;
}) {
  const source = currentChoices(integration, house)[capability];
  return source ? (
    <div className="mt-3">
      <SourceValues capability={capability} source={source} house={house} />
    </div>
  ) : null;
}

function Settings({
  integration,
  fields,
  own,
  onEdit,
}: {
  integration: IntegrationInfo;
  fields: Field[];
  own: ConnectionsHouse["instances"];
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const show = (f: Field): string => {
    const value = integration.settingValues[f.key] || (f.defaultValue ?? "");
    if (!value) return t("connections.settings.empty");
    if (f.type === "password") return t("connections.settings.hidden");
    if (f.type === "boolean") return t(value === "true" ? "common.yes" : "common.no");
    return f.unit ? `${value}\u202f${f.unit}` : value;
  };
  const lines = [
    ...own.flatMap((s) =>
      s.form.inputs.map((input) => ({
        key: `${s.id}-${input.key}`,
        // Two of them, for two dongles: each line says whose it is.
        label: own.length > 1 ? `${localized(input.label)} (${s.name})` : localized(input.label),
        value: shownInput(input, s.inputs[input.key], t),
        folded: input.default !== undefined,
      })),
    ),
    ...fields.map((f) => ({ key: f.key, label: f.label, value: show(f), folded: f.advanced })),
  ];
  const folded = lines.filter((l) => l.folded).length;
  // All of them folded would leave a title and nothing under it.
  const all = open || folded === lines.length;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section>
      <div className="flex items-baseline justify-between mb-2">
        <h2 className="text-lead font-semibold text-text">{t("connections.settings.title")}</h2>
        {onEdit && (
          <button
            type="button"
            className="text-small font-medium text-primary hover:underline cursor-pointer"
            onClick={onEdit}
          >
            {t("connections.settings.edit")}
          </button>
        )}
      </div>
      <div className="card px-4">
        <dl className="divide-y divide-border-light">
          {lines
            .filter((l) => all || !l.folded)
            .map((l) => (
              <Fact key={l.key} label={l.label}>
                {l.value}
              </Fact>
            ))}
        </dl>
        {folded > 0 && folded < lines.length && (
          <button
            type="button"
            aria-expanded={open}
            className={`${btnLink} inline-flex items-center gap-1.5`}
            onClick={() => setOpen(!open)}
          >
            <Chevron size={14} strokeWidth={1.5} />
            {t("services.form.advanced")}
          </button>
        )}
      </div>
    </section>
  );
}

/** One need of the integration, and where it is met. */
function SourceRow({
  source,
  house,
  locked,
  onChange,
  onAdd,
  onUse,
  onLeave,
}: {
  source: IntegrationSource;
  house: ConnectionsHouse;
  /** A setup is under way: one at a time. */
  locked: boolean;
  onChange: () => void;
  onAdd: (service: ServiceCatalogItem) => void;
  /** Take these instances from now on. */
  onUse: (instanceIds: string[]) => void;
  onLeave: (service: ServiceInstanceView, left: string[]) => void;
}) {
  const { t } = useTranslation();
  const { capability, instances, multiple } = source;
  const used = house.instances.filter((i) => instances.includes(i.id));
  const external = house.externals.find((e) => e.key === source.external);
  const name = capabilityName(capability, house);
  const another =
    multiple &&
    house.canInstall &&
    providersOf(capability, house.services).find((s) => s.compatible && s.manifest.multiple);
  // Installed on its own, or left earlier: it can be used beside the others.
  const free =
    multiple && used.length > 0
      ? house.instances.filter(
          (i) => i.provides.includes(capability) && !instances.includes(i.id) && !i.busy,
        )
      : [];
  const link = "text-body text-text hover:text-primary hover:underline break-words";
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
      <ul className="min-w-28 flex-1 space-y-1">
        {used.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-x-3">
            <Link to={servicePath(i.id)} className={link}>
              {i.name}
            </Link>
            <ToneLabel tone={serviceTone(i.state)}>{t(`services.state.${i.state}`)}</ToneLabel>
            {used.length > 1 && (
              <button
                type="button"
                className={btnLink}
                disabled={locked}
                aria-label={t("connections.need.stopUsingOne", { name: i.name })}
                onClick={() =>
                  onLeave(
                    i,
                    instances.filter((other) => other !== i.id),
                  )
                }
              >
                {t("connections.need.stopUsing")}
              </button>
            )}
          </li>
        ))}
        {external && (
          <li>
            <Link to={externalPath(external.key)} className={link}>
              {name}
            </Link>
            <span className="block text-caption text-text-tertiary break-all">
              {t("connections.need.elsewhere", { address: Object.values(external.values)[0] })}
            </span>
          </li>
        )}
        {used.length === 0 && !external && (
          <li className="text-body text-text">
            {name}
            <span className="block text-caption text-text-tertiary">
              {t(source.optional ? "connections.need.unusedOptional" : "connections.need.unset")}
            </span>
          </li>
        )}
      </ul>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {free.map((i) => (
          <button
            key={i.id}
            type="button"
            className={btnLink}
            disabled={locked}
            onClick={() => onUse([...instances, i.id])}
          >
            {t("connections.need.useToo", { name: i.name })}
          </button>
        ))}
        {another && used.length > 0 && (
          <button
            type="button"
            className={`${btnLink} inline-flex items-center gap-1`}
            disabled={locked}
            onClick={() => onAdd(another)}
          >
            <Plus size={14} strokeWidth={1.5} />
            {t("connections.need.addAnother")}
          </button>
        )}
        {/* With several, one would not know which is being left. */}
        {used.length < 2 && (
          <button
            type="button"
            className={btnLink}
            disabled={locked}
            aria-label={
              used.length > 0 || external ? t("connections.change.title", { name }) : undefined
            }
            onClick={onChange}
          >
            {t(used.length > 0 || external ? "connections.change.action" : "connections.add")}
          </button>
        )}
      </div>
    </li>
  );
}
