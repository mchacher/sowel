import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import type {
  ManualInstall,
  SerialDevice,
  ServiceCatalogItem,
  ServiceFormDef,
  ServiceInputDef,
  ServiceInstanceView,
  ServiceRequirementSource,
} from "../../types";
import {
  getSerialDevices,
  prepareManualInstall,
  reconfigureService,
  updateService,
  type ServiceSettings,
} from "../../api";
import { keptDataOf, useServices, type InstallStep, type KeptData } from "../../store/useServices";
import {
  defaultSource,
  freeName,
  initialValues,
  inputProblem,
  newQuestions,
  sourceComplete,
  withDevice,
  type InputValues,
  type SourceChoice,
} from "../../lib/service-form";
import { formatDateTime } from "../../lib/format";
import { serviceErrorText } from "../../lib/service-text";
import { useShown } from "../../lib/show-problem";
import { btnPrimary, btnSecondary, Refusal } from "../shared-access/ui";
import { InputField, SourceField, TextField, ToggleField } from "./ServiceForm";
import { btnLink, OperationSteps } from "./ServiceBits";
import { ManualResult } from "./ManualResult";
import { SidePanel } from "./SidePanel";

export type ServicePanelTarget =
  | { mode: "install" | "manual"; service: ServiceCatalogItem; plugins?: string[] }
  | { mode: "edit"; instance: ServiceInstanceView }
  /** The new version asks something the instance has no answer for. */
  | { mode: "update"; instance: ServiceInstanceView; service: ServiceCatalogItem };

const NEW_DATA = "new";

/** What the form of a target asks, and what it starts from. */
function formOf(target: ServicePanelTarget): ServiceFormDef {
  if (target.mode === "edit") return target.instance.form;
  if (target.mode === "update") return newQuestions(target.service, target.instance);
  return target.service.manifest;
}

/**
 * Spec 238 — the form of a service: to install it (then its steps), to change
 * it, to answer what a new version asks, or to prepare an install by hand.
 */
export function ServicePanel({
  target,
  onClose,
  onDone,
}: {
  target: ServicePanelTarget;
  onClose: () => void;
  /** An install ended well, or a change began. */
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const instances = useServices((s) => s.instances);
  const catalog = useServices((s) => s.catalog);
  const available = useServices((s) => s.availability?.available === true);
  const run = useServices((s) => s.install);

  const instance = target.mode === "edit" || target.mode === "update" ? target.instance : null;
  const service = target.mode === "edit" ? null : target.service;
  const [manual, setManual] = useState(target.mode === "manual");
  const [form] = useState(() => formOf(target));
  const [name, setName] = useState(() => instance?.name ?? freeName(service!.name, instances));
  const [values, setValues] = useState<InputValues>(() =>
    initialValues(
      instance?.serviceId ?? service!.id,
      form.inputs,
      instance?.inputs ?? {},
      instances.filter((i) => i.id !== instance?.id),
    ),
  );
  const [sources, setSources] = useState<Record<string, SourceChoice>>(() =>
    Object.fromEntries(
      form.requires.map((need) => {
        const linked = instance?.requires[need.capability];
        if (linked) return [need.capability, { kind: "instance", instanceId: linked }];
        if (linked === null) return [need.capability, { kind: "keep" }];
        // A service installed along the way is for a first install only.
        return [need.capability, defaultSource(need, instances, instance ? [] : catalog)];
      }),
    ),
  );
  const [initialSources] = useState(sources);
  const [start, setStart] = useState(true);
  const [advanced, setAdvanced] = useState(instance !== null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kept, setKept] = useState<KeptData[]>([]);
  const [keptChoice, setKeptChoice] = useState<string | null>(null);
  const [byHand, setByHand] = useState<ManualInstall | null>(null);
  const [following, setFollowing] = useState(false);

  // null: Sowel cannot list them, the path is typed.
  const [devices, setDevices] = useState<SerialDevice[] | null>(null);
  const asksDevice = form.inputs.some((i) => i.type === "serial");
  const [listing, setListing] = useState(asksDevice && available);
  useEffect(() => {
    if (!asksDevice || !available) return;
    let cancelled = false;
    getSerialDevices()
      .then((found) => !cancelled && setDevices(found))
      .catch(() => {})
      .finally(() => !cancelled && setListing(false));
    return () => {
      cancelled = true;
    };
  }, [asksDevice, available]);

  const done = following && run?.status === "done";
  useEffect(() => {
    if (done) onDone?.();
    // Once per install, whatever the caller passes at each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  if (following && run) {
    return (
      <InstallProgress
        icon={service!.icon}
        name={service!.name}
        onClose={() => {
          // Read here: the page has no need to tell it again.
          if (run.status !== "running") useServices.getState().clearInstall();
          onClose();
        }}
        onBack={() => {
          // What the first part installed is there: the next try uses it.
          setSources((before) =>
            Object.fromEntries(
              Object.entries(before).map(([capability, source]) => {
                const id = source.kind === "new" ? run.made[source.serviceId] : undefined;
                return [capability, id ? { kind: "instance", instanceId: id } : source];
              }),
            ),
          );
          if (run.kept.length > 0) {
            setKept(run.kept);
            setKeptChoice(null);
            setTried(false);
          }
          setFollowing(false);
          useServices.getState().clearInstall();
        }}
      />
    );
  }

  const isAdvanced = (input: ServiceInputDef) =>
    input.default !== undefined && input.type !== "toggle";
  const sourceOf = (capability: string): SourceChoice => {
    const chosen = sources[capability];
    // By hand, Sowel fills nothing: the values are typed.
    return manual && chosen.kind !== "external" ? { kind: "external", values: {} } : chosen;
  };
  const nameMissing = !manual && name.trim() === "";
  const wrongInputs = form.inputs.filter((i) => inputProblem(i, values[i.key]) !== null);
  const complete =
    !nameMissing &&
    wrongInputs.length === 0 &&
    form.requires.every((need) => sourceComplete(need, sourceOf(need.capability)));

  const requiresFor = (previousId: string | null): Record<string, ServiceRequirementSource> =>
    Object.fromEntries(
      form.requires.flatMap((need) => {
        const source = sources[need.capability];
        if (source.kind === "keep") return [];
        if (source.kind === "new") {
          return [[need.capability, { kind: "instance", instanceId: previousId ?? "" }]];
        }
        return [[need.capability, source]];
      }),
    );

  const installSteps = (): InstallStep[] => {
    const plugins = target.mode === "install" ? target.plugins : undefined;
    const along = Object.values(sources).flatMap((source): InstallStep[] => {
      const first = source.kind === "new" && catalog.find((s) => s.id === source.serviceId);
      if (!first) return [];
      return [
        {
          serviceId: first.id,
          request: () => ({
            serviceId: first.id,
            name: freeName(first.name, instances),
            inputs: initialValues(first.id, first.manifest.inputs, {}, instances),
          }),
        },
      ];
    });
    return [
      ...along,
      {
        serviceId: service!.id,
        request: (previousId) => ({
          serviceId: service!.id,
          name: name.trim(),
          inputs: values,
          requires: requiresFor(previousId),
          start,
          ...(keptChoice !== null ? { keptData: keptChoice } : {}),
          ...(plugins ? { plugins } : {}),
        }),
      },
    ];
  };

  const settings = (): ServiceSettings => {
    const moved = form.requires.some(
      (need) =>
        JSON.stringify(sources[need.capability]) !==
        JSON.stringify(initialSources[need.capability]),
    );
    return {
      ...(target.mode === "edit" ? { name: name.trim() } : {}),
      inputs: values,
      ...(moved || target.mode === "update" ? { requires: requiresFor(null) } : {}),
    };
  };

  const submit = async () => {
    setTried(true);
    setError(null);
    if (!complete || (kept.length > 0 && keptChoice === null)) {
      if (wrongInputs.some(isAdvanced)) setAdvanced(true);
      return;
    }
    setBusy(true);
    try {
      if (manual) {
        const external = Object.fromEntries(
          form.requires.map((need) => {
            const source = sourceOf(need.capability);
            return [need.capability, source.kind === "external" ? source.values : {}];
          }),
        );
        setByHand(await prepareManualInstall(service!.id, { inputs: values, external }));
      } else if (instance) {
        const change = target.mode === "edit" ? reconfigureService : updateService;
        useServices.getState().upsert(await change(instance.id, settings()));
        onDone?.();
        onClose();
      } else {
        await useServices.getState().runInstall(installSteps());
        setFollowing(true);
      }
    } catch (err) {
      const found = keptDataOf(err);
      if (found.length > 0) setKept(found);
      else setError(serviceErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const field = (input: ServiceInputDef) => (
    <InputField
      key={input.key}
      input={input}
      value={values[input.key]}
      showProblem={tried}
      devices={devices}
      self={instance?.name}
      onChange={(value) => {
        const next = { ...values, [input.key]: value };
        const device = devices?.find((d) => input.type === "serial" && d.path === value);
        setValues(withDevice(form.inputs, next, device));
      }}
    />
  );

  const mode = manual ? "manual" : target.mode;
  const title = t(`services.panel.${mode}`, { name: service?.name ?? instance?.name });
  const subtitle = t("services.version", {
    version: service?.upstreamVersion ?? instance?.upstreamVersion,
  });
  const icon = service?.icon ?? instance!.icon;

  if (byHand) {
    return (
      <SidePanel icon={icon} title={title} subtitle={subtitle} onClose={onClose}>
        <ManualResult result={byHand} onBack={() => setByHand(null)} />
      </SidePanel>
    );
  }

  return (
    <SidePanel
      icon={icon}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <>
          {target.mode === "install" && (
            <button type="button" className={btnLink} onClick={() => setManual(!manual)}>
              {t(manual ? "services.panel.withSowel" : "services.byHand")}
            </button>
          )}
          <button type="button" className={`${btnSecondary} ml-auto`} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={`${btnPrimary} inline-flex items-center gap-2`}
            onClick={() => void submit()}
            disabled={busy || listing}
          >
            {busy && <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />}
            {t(`services.submit.${mode}`)}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Refusal>{error}</Refusal>}
        {!manual && kept.length > 0 && (
          <KeptDataChoice
            kept={kept}
            choice={keptChoice}
            onChange={setKeptChoice}
            missing={tried && keptChoice === null}
          />
        )}
        {mode === "manual" && (
          <p className="text-small text-text-secondary">{t("services.manual.intro")}</p>
        )}
        {mode === "update" && (
          <p className="text-small text-text-secondary">{t("services.update.asks")}</p>
        )}
        {(mode === "install" || mode === "edit") && (
          <TextField
            id="service-name"
            label={t("services.form.name")}
            value={name}
            onChange={setName}
            help={service?.manifest.multiple ? t("services.form.nameHint") : undefined}
            problem={tried && nameMissing ? t("services.form.required") : undefined}
          />
        )}
        {listing ? (
          <p className="flex items-center gap-2 text-small text-text-tertiary">
            <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
            {t("services.form.listing")}
          </p>
        ) : (
          form.inputs.filter((i) => !isAdvanced(i)).map(field)
        )}
        {form.requires.map((need) => (
          <SourceField
            key={need.capability}
            need={need}
            source={sourceOf(need.capability)}
            onChange={(source) => setSources((s) => ({ ...s, [need.capability]: source }))}
            instances={instances}
            catalog={catalog}
            self={instance?.id}
            keepable={initialSources[need.capability].kind === "keep"}
            externalOnly={manual}
            showProblem={tried}
          />
        ))}
        {(form.inputs.some(isAdvanced) || mode === "install") && (
          <>
            {instance === null && (
              <button
                type="button"
                aria-expanded={advanced}
                className={`${btnLink} inline-flex items-center gap-1.5`}
                onClick={() => setAdvanced(!advanced)}
              >
                {advanced ? (
                  <ChevronDown size={14} strokeWidth={1.5} />
                ) : (
                  <ChevronRight size={14} strokeWidth={1.5} />
                )}
                {t("services.form.advanced")}
              </button>
            )}
            {advanced && form.inputs.filter(isAdvanced).map(field)}
            {advanced && mode === "install" && (
              <ToggleField
                label={t("services.form.noStart")}
                help={t("services.form.noStartHint")}
                checked={!start}
                onChange={(next) => setStart(!next)}
              />
            )}
          </>
        )}
      </div>
    </SidePanel>
  );
}

export function KeptDataChoice({
  name = "kept-data",
  kept,
  choice,
  onChange,
  missing,
}: {
  /** Apart from the others when a form asks for several services. */
  name?: string;
  kept: KeptData[];
  choice: string | null;
  onChange: (choice: string) => void;
  missing: boolean;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLFieldSetElement>(null);
  useShown(box);
  const options = [
    ...kept.map((k) => ({
      value: k.containerName,
      label: t("services.kept.reuse", { name: k.name }),
      text: [
        k.createdAt && t("services.kept.since", { date: formatDateTime(k.createdAt) }),
        t("services.kept.reuseHint"),
      ]
        .filter(Boolean)
        .join(" "),
    })),
    { value: NEW_DATA, label: t("services.kept.fresh"), text: t("services.kept.freshHint") },
  ];
  return (
    <fieldset
      ref={box}
      role="radiogroup"
      tabIndex={-1}
      aria-invalid={missing || undefined}
      className="bg-background rounded-md p-3 outline-none"
    >
      <legend className="sr-only">{t("services.kept.title")}</legend>
      <p className="text-small font-semibold text-text">{t("services.kept.title")}</p>
      {options.map((o) => (
        <RadioRow
          key={o.value}
          name={name}
          label={o.label}
          text={o.text}
          checked={choice === o.value}
          onChange={() => onChange(o.value)}
        />
      ))}
      {missing && <Refusal>{t("services.kept.choose")}</Refusal>}
    </fieldset>
  );
}

export function RadioRow({
  name,
  label,
  text,
  checked,
  onChange,
}: {
  name: string;
  label: string;
  text: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex gap-3 py-2 cursor-pointer">
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        className="mt-1 accent-primary-fill"
      />
      <span>
        <span className="block text-small font-medium text-text">{label}</span>
        <span className="block text-caption text-text-tertiary">{text}</span>
      </span>
    </label>
  );
}

/** The steps of the install under way, one service after the other. */
function InstallProgress({
  icon,
  name,
  onClose,
  onBack,
}: {
  icon: string;
  name: string;
  onClose: () => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const run = useServices((s) => s.install)!;
  const steps = useServices((s) => (run.instanceId ? s.progress[run.instanceId] : undefined)) ?? [];
  const catalog = useServices((s) => s.catalog);
  const alive = useServices((s) => s.instances.some((i) => i.id === run.instanceId));
  const nameOf = (id: string) => catalog.find((s) => s.id === id)?.name ?? id;
  const told = steps.some((s) => s.status === "failed");
  return (
    <SidePanel
      icon={icon}
      title={t("services.panel.installing", { name })}
      subtitle={t(`services.install.${run.status}`)}
      onClose={onClose}
      footer={
        run.status === "running" ? undefined : (
          <>
            {run.status === "failed" && !alive && (
              <button type="button" className={btnSecondary} onClick={onBack}>
                {t("services.install.back")}
              </button>
            )}
            {alive && (
              <button
                type="button"
                className={btnSecondary}
                onClick={() => {
                  onClose();
                  navigate(`/connections/services/${run.instanceId}`);
                }}
              >
                {t("services.open")}
              </button>
            )}
            <button type="button" className={`${btnPrimary} ml-auto`} onClick={onClose}>
              {t("common.close")}
            </button>
          </>
        )
      }
    >
      {run.serviceIds.length > 1 && (
        <p className="text-small font-semibold text-text mb-3">
          {t("services.install.part", {
            current: run.current + 1,
            total: run.serviceIds.length,
            name: nameOf(run.serviceIds[run.current]),
          })}
        </p>
      )}
      {run.refusal ? <Refusal>{run.refusal}</Refusal> : <OperationSteps steps={steps} />}
      {run.status === "failed" && !run.refusal && !told && (
        <Refusal>{t("services.install.noReason")}</Refusal>
      )}
    </SidePanel>
  );
}
