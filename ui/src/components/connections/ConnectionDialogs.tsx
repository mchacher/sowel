import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { IntegrationInfo, ServiceCatalogItem, ServiceInstanceView } from "../../types";
import {
  reconfigureService,
  restartIntegration,
  uninstallPlugin,
  uninstallService,
  updateSettings,
} from "../../api";
import { startSetup } from "../../api/connections";
import { freeName, inputProblem, withDevice, type InputValues } from "../../lib/service-form";
import { showProblem } from "../../lib/show-problem";
import { useServices } from "../../store/useServices";
import { InputField, TextField } from "../services/ServiceForm";
import { Dialog, Refusal } from "../shared-access/ui";
import { fieldProblem, type Entry, type Field, type FieldProblem } from "./catalog";
import { NeedsFields } from "./NeedsFields";
import { currentChoices, fellowUsers, orphansAfter, sameSource } from "./needs";
import { SettingInput } from "./SettingInput";
import { capabilityName, listNames, nameOf, refusalText, refusedFields, without } from "./texts";
import { reloadHouse } from "./house-store";
import { type ConnectionsHouse } from "./useHouse";
import { useNeedsForm, useSerialDevices } from "./useNeedsForm";
import { btnDangerFill, btnPrimary, btnSecondary } from "../ui/buttons";

function Buttons({
  onClose,
  busy,
  label,
  busyLabel,
  danger = false,
  disabled = false,
}: {
  onClose: () => void;
  busy: boolean;
  label: string;
  busyLabel: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex justify-end gap-3 pt-2">
      <button type="button" className={btnSecondary} onClick={onClose}>
        {t("common.cancel")}
      </button>
      <button
        type="submit"
        className={danger ? btnDangerFill : btnPrimary}
        disabled={busy || disabled}
      >
        {busy ? busyLabel : label}
      </button>
    </div>
  );
}

/** The settings of an integration, and those of the services it alone uses. */
export function SettingsDialog({
  integration,
  entry,
  fields,
  own,
  onClose,
}: {
  integration: IntegrationInfo;
  entry: Entry;
  fields: Field[];
  own: ServiceInstanceView[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const stored = (f: Field) => f.type === "password" && !!integration.settingValues[f.key];
  const [shown] = useState(() =>
    Object.fromEntries(
      fields.map((f) => [
        f.key,
        f.type === "password" ? "" : integration.settingValues[f.key] || (f.defaultValue ?? ""),
      ]),
    ),
  );
  const [values, setValues] = useState(shown);
  const [shownInputs] = useState<Record<string, InputValues>>(() =>
    Object.fromEntries(own.map((s) => [s.id, s.inputs])),
  );
  const [answers, setAnswers] = useState(shownInputs);
  // One may be linked to the integration while this is open.
  const answersOf = (s: ServiceInstanceView) => answers[s.id] ?? s.inputs;
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<Record<string, FieldProblem>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLFormElement>(null);
  /** A part went through before the refusal. */
  const [partly, setPartly] = useState(false);
  const devices = useSerialDevices(own.some((s) => s.form.inputs.some((i) => i.type === "serial")));
  const problemOf = (f: Field) =>
    stored(f) && !values[f.key]
      ? null
      : (refused[f.key] ?? fieldProblem(f, values[f.key], integration.settingValues[f.key]));
  const wrong =
    fields.some((f) => problemOf(f) !== null) ||
    own.some((s) => s.form.inputs.some((i) => inputProblem(i, answersOf(s)[i.key]) !== null));

  const save = async () => {
    setTried(true);
    if (wrong) return showProblem(box.current);
    setBusy(true);
    setError(null);
    setPartly(false);
    let saved = false;
    try {
      // Only what was changed here: the rest may have been changed elsewhere since.
      const typed = fields.filter((f) => values[f.key].trim() !== shown[f.key]);
      if (typed.length > 0) {
        await updateSettings(
          Object.fromEntries(
            typed.map((f) => [`integration.${entry.id}.${f.key}`, values[f.key].trim()]),
          ),
        );
        saved = true;
      }
      for (const s of own) {
        const next = answersOf(s);
        const before = shownInputs[s.id] ?? s.inputs;
        const changed = s.form.inputs.filter((i) => next[i.key] !== before[i.key]);
        if (changed.length === 0) continue;
        const inputs = Object.fromEntries(changed.map((i) => [i.key, next[i.key]]));
        useServices.getState().upsert(await reconfigureService(s.id, { inputs }));
        saved = true;
      }
      const restarts = integration.enabled !== false && fields.length > 0;
      saved = false;
      if (restarts) await restartIntegration(entry.id);
      void reloadHouse();
      onClose();
    } catch (err) {
      const list = refusedFields(err, entry.id);
      if (list) setRefused(list);
      else setError(refusalText(err, [entry], t));
      setBusy(false);
      // Used at once, whether the rest is tried again or given up.
      if (saved) {
        setPartly(true);
        if (integration.enabled !== false) await restartIntegration(entry.id).catch(() => {});
      }
      void reloadHouse();
    }
  };

  return (
    <Dialog title={t("connections.settings.of", { name: entry.name })} onClose={onClose}>
      <form
        ref={box}
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {own.map((s) => (
          <fieldset key={s.id} className="space-y-4">
            {own.length > 1 && (
              <legend className="mb-2 text-small font-semibold text-text">{s.name}</legend>
            )}
            {s.form.inputs.map((input) => (
              <InputField
                key={input.key}
                scope={s.id}
                input={input}
                value={answersOf(s)[input.key]}
                showProblem={tried}
                devices={devices}
                self={s.name}
                noDevice={t("connections.need.noDongle")}
                onChange={(value) => {
                  const found = devices?.find((d) => input.type === "serial" && d.path === value);
                  const next = { ...answersOf(s), [input.key]: value };
                  setAnswers({ ...answers, [s.id]: withDevice(s.form.inputs, next, found) });
                }}
              />
            ))}
          </fieldset>
        ))}
        {fields.map((f) => (
          <SettingInput
            key={f.key}
            field={f}
            value={values[f.key]}
            stored={stored(f)}
            problem={tried ? problemOf(f) : null}
            onChange={(value) => {
              setRefused(without(refused, f.key));
              setValues({ ...values, [f.key]: value });
            }}
          />
        ))}
        {error && (
          <Refusal>{partly ? `${error} ${t("connections.settings.partly")}` : error}</Refusal>
        )}
        <Buttons
          onClose={onClose}
          busy={busy}
          label={t("common.save")}
          busyLabel={t("connections.saving")}
        />
      </form>
    </Dialog>
  );
}

/** Another source for one need of an integration, and for those that share it. */
export function ChangeSourceDialog({
  integration,
  entry,
  capability,
  adding,
  house,
  onClose,
  onStarted,
}: {
  integration: IntegrationInfo;
  entry: Entry;
  capability: string;
  /** A service to install beside those in use, through the same sources as them. */
  adding?: ServiceCatalogItem;
  house: ConnectionsHouse;
  onClose: () => void;
  /** The integrations that move, this one first. */
  onStarted: (moved: string[]) => void;
}) {
  const { t } = useTranslation();
  const [current] = useState(() => currentChoices(integration, house));
  const [fellows] = useState(() =>
    adding ? [] : fellowUsers(integration, capability, house.integrations),
  );
  const [serviceName, setServiceName] = useState(() =>
    adding ? freeName(adding.name, house.instances) : "",
  );
  const box = useRef<HTMLFormElement>(null);
  const [also, setAlso] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useNeedsForm(entry.requires, house, {
    push: entry.kind === "push",
    initial: adding ? { ...current, [capability]: { kind: "new", serviceId: adding.id } } : current,
  });
  const chosen = form.needs.find((n) => n.capability === capability)?.choice;
  const same = !chosen || sameSource(current[capability], chosen);
  const name = capabilityName(capability, house);
  // Doing without is for this one alone.
  const others = chosen?.kind === "none" ? [] : fellows;
  // One more of a kind it can have several of: the one it has stays.
  const stays =
    !adding &&
    chosen?.kind === "new" &&
    entry.requires.some((r) => r.capability === capability && r.combine === "comma-list")
      ? house.instances.filter(
          (i) => i.plugins.includes(integration.id) && i.provides.includes(capability),
        )
      : [];
  // The services of this integration that take the same thing move with it.
  const followers = house.instances
    .filter((i) => i.plugins.includes(integration.id) && capability in i.requires)
    .map((i) => i.name);

  const submit = async (insist = false) => {
    setError(null);
    setBusy(true);
    try {
      if (!(await form.check(insist))) return showProblem(box.current);
      const moved = also ? others : [];
      const sources = form.sources();
      const mine = sources[capability];
      if (adding && mine.kind === "new" && serviceName.trim()) mine.name = serviceName.trim();
      const job = await startSetup(integration.id, {
        sources,
        ...(moved.length > 0 ? { alsoFor: { [capability]: moved } } : {}),
      });
      useServices.setState({ setup: job });
      onStarted([integration.id, ...moved]);
      onClose();
    } catch (err) {
      if (!form.takeRefusal(err)) setError(refusalText(err, house.entries, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={
        adding
          ? t("connections.setup.title", { name: adding.name })
          : t("connections.change.title", { name })
      }
      onClose={onClose}
      wide
    >
      <form
        ref={box}
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {/* What was tried is what is sent. */}
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {adding && (
            <TextField
              id="service-name"
              label={t("services.form.name")}
              value={serviceName}
              onChange={setServiceName}
              help={t("services.form.nameHint")}
            />
          )}
          <NeedsFields
            adding={adding !== undefined}
            form={form}
            requires={entry.requires}
            house={house}
            open={capability}
            onInsist={() => void submit(true)}
          />
        </fieldset>
        {others.length > 0 && (
          <Check checked={also} onChange={setAlso}>
            {t("connections.change.also", {
              names: listNames(
                others.map((id) => nameOf(id, house.entries)),
                t,
              ),
            })}
          </Check>
        )}
        {stays.length > 0 && (
          <p className="text-small text-text-secondary">
            {t("connections.change.stays", {
              count: stays.length,
              names: listNames(
                stays.map((i) => i.name),
                t,
              ),
            })}
          </p>
        )}
        {followers.length > 0 && (
          <p className="text-small text-text-secondary">
            {t("connections.change.follows", {
              count: followers.length,
              names: listNames(followers, t),
            })}
          </p>
        )}
        {error && <Refusal>{error}</Refusal>}
        <Buttons
          onClose={onClose}
          busy={busy}
          disabled={same}
          label={t(adding ? "connections.add" : "connections.change.action")}
          busyLabel={t(adding ? "connections.setup.busy" : "connections.change.busy")}
        />
      </form>
    </Dialog>
  );
}

/** Removes an integration, then the services nothing uses any more. */
export function RemoveDialog({
  integration,
  entry,
  instances,
  onClose,
  onRemoved,
}: {
  integration: IntegrationInfo;
  entry: Entry;
  instances: ServiceInstanceView[];
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { t } = useTranslation();
  const [orphans] = useState(() => orphansAfter(entry.id, instances));
  const [also, setAlso] = useState(true);
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const names = listNames(
    orphans.map((o) => o.name),
    t,
  );
  const count = integration.deviceCount;

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!gone) {
        await uninstallPlugin(entry.id);
        setGone(true);
      }
      const { upsert, waitForEnd } = useServices.getState();
      for (const { id } of also ? orphans : []) {
        // A second try takes up where the first stopped.
        if (!useServices.getState().instances.some((i) => i.id === id)) continue;
        upsert(await uninstallService(id, { deleteData: false }));
        await waitForEnd(id);
        const left = useServices.getState().instances.find((i) => i.id === id);
        if (left) {
          setError(t("connections.remove.serviceLeft", { name: left.name }));
          setBusy(false);
          return;
        }
      }
      onRemoved();
    } catch (err) {
      setError(refusalText(err, [entry], t));
      setBusy(false);
    }
  };
  // Half done, there is nothing to go back to on the page.
  const close = busy ? () => {} : gone ? onRemoved : onClose;
  return (
    <Dialog title={t("connections.remove.title", { name: entry.name })} onClose={close}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void remove();
        }}
      >
        <p className="text-body text-text">
          {count === 0
            ? t("connections.remove.noDevice")
            : t("connections.remove.devices", { count, name: entry.name })}
        </p>
        {orphans.length > 0 && (
          <div>
            <Check checked={also} onChange={setAlso}>
              {t("connections.remove.also", { count: orphans.length, names })}
            </Check>
            {also && (
              <p className="pl-7 mt-1 text-caption text-text-tertiary">
                {t("connections.remove.kept")}
              </p>
            )}
          </div>
        )}
        {gone && error && (
          <p className="text-small text-text-secondary">
            {t("connections.remove.half", { name: entry.name })}{" "}
            <Link to="/connections" className="text-primary hover:underline">
              {t("connections.title")}
            </Link>
          </p>
        )}
        {error && <Refusal>{error}</Refusal>}
        <Buttons
          danger
          onClose={close}
          busy={busy}
          label={t(gone ? "common.retry" : "connections.remove.action")}
          busyLabel={t("connections.remove.busy")}
        />
      </form>
    </Dialog>
  );
}

function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: string;
}) {
  return (
    <label className="flex gap-3 text-small text-text cursor-pointer">
      <input
        type="checkbox"
        className="mt-0.5 accent-primary-fill shrink-0"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
}
