import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  SerialDevice,
  ServiceCatalogItem,
  ServiceInputDef,
  ServiceInputValue,
  ServiceInstanceView,
  ServiceRequireDef,
} from "../../types";
import { inputProblem, providersOf, type SourceChoice } from "../../lib/service-form";
import { localized } from "../../lib/service-text";
import { inputBadCls, inputCls, labelCls } from "../shared-access/ui";
import { Switch } from "../ui/Switch";

export function TextField({
  id,
  label,
  value,
  onChange,
  help,
  problem,
  secret,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  help?: string;
  problem?: string;
  secret?: boolean;
  placeholder?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className={labelCls}>
        {label}
      </label>
      <input
        id={id}
        type={secret ? "password" : "text"}
        autoComplete={secret ? "new-password" : "off"}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem || help ? `${id}-text` : undefined}
        className={`w-full ${problem ? inputBadCls : inputCls}`}
      />
      <FieldText id={`${id}-text`} help={help} problem={problem} />
    </div>
  );
}

function FieldText({ id, help, problem }: { id: string; help?: string; problem?: string }) {
  if (!problem && !help) return null;
  return (
    <p id={id} className={`text-caption mt-1 ${problem ? "text-error" : "text-text-tertiary"}`}>
      {problem ?? help}
    </p>
  );
}

export function ToggleField({
  label,
  help,
  checked,
  onChange,
}: {
  label: string;
  help?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-small font-medium text-text">{label}</p>
        {help && <p className="text-caption text-text-tertiary">{help}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

/** Not a path anyone picks: the entry of the list that opens a text field. */
const TYPED = "typed";

/** One question of a service's manifest. */
export function InputField({
  input,
  value,
  onChange,
  showProblem,
  devices,
  self,
  noDevice,
  scope,
}: {
  input: ServiceInputDef;
  value: ServiceInputValue | undefined;
  onChange: (value: ServiceInputValue) => void;
  showProblem: boolean;
  /** The USB devices of the host; null when Sowel cannot list them. */
  devices: SerialDevice[] | null;
  /** Name of the service being edited: its own device is not taken. */
  self?: string;
  /** What to say when no device is found, where the list is read again by itself. */
  noDevice?: string;
  /** Tells two services apart in one form. */
  scope?: string;
}) {
  const { t } = useTranslation();
  const id = `service-input-${scope ? `${scope}-` : ""}${input.key}`;
  const text = typeof value === "string" ? value : "";
  const known = devices?.some((d) => d.path === text) ?? false;
  const [typing, setTyping] = useState(false);
  const label = localized(input.label);
  const help = input.help && localized(input.help);
  const found = showProblem ? inputProblem(input, value) : null;
  const problem = found ? t(`services.form.${found}`) : undefined;

  if (input.type === "toggle") {
    return <ToggleField label={label} help={help} checked={value === true} onChange={onChange} />;
  }

  if (input.type === "text" || (input.type === "serial" && !devices?.length)) {
    const nothing = input.type === "serial" && devices !== null;
    return (
      <TextField
        id={id}
        label={label}
        value={text}
        onChange={onChange}
        help={nothing ? (noDevice ?? t("services.form.noDevice")) : help}
        problem={problem}
      />
    );
  }

  const byHand = input.type === "serial" && (typing || (text !== "" && !known));
  return (
    <div>
      <label htmlFor={id} className={labelCls}>
        {label}
      </label>
      <select
        id={id}
        value={byHand ? TYPED : text}
        onChange={(e) => {
          setTyping(e.target.value === TYPED);
          onChange(e.target.value === TYPED ? "" : e.target.value);
        }}
        aria-invalid={problem ? true : undefined}
        aria-describedby={`${id}-text`}
        className={`w-full ${problem ? inputBadCls : inputCls}`}
      >
        <option value="" disabled>
          {t("services.form.choose")}
        </option>
        {input.type === "choice"
          ? input.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {localized(o.label)}
              </option>
            ))
          : devices?.map((d) => {
              const taken = d.usedBy !== null && d.usedBy !== self;
              return (
                <option key={d.path} value={d.path} disabled={taken}>
                  {taken ? t("services.form.deviceTaken", { name: d.name, by: d.usedBy }) : d.name}
                </option>
              );
            })}
        {input.type === "serial" && <option value={TYPED}>{t("services.form.deviceTyped")}</option>}
      </select>
      {byHand && (
        <input
          aria-label={t("services.form.deviceAddress")}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full mt-2 font-mono ${problem ? inputBadCls : inputCls}`}
        />
      )}
      <FieldText id={`${id}-text`} problem={problem} help={help} />
    </div>
  );
}

/** Named by the service of the catalogue that provides it. */
const sourceName = (capability: string, catalog: ServiceCatalogItem[]): string =>
  providersOf(capability, catalog)[0]?.name ?? capability;

const encode = (s: SourceChoice): string =>
  s.kind === "instance" ? `i:${s.instanceId}` : s.kind === "new" ? `n:${s.serviceId}` : s.kind;

function decode(value: string, before: SourceChoice): SourceChoice {
  if (value.startsWith("i:")) return { kind: "instance", instanceId: value.slice(2) };
  if (value.startsWith("n:")) return { kind: "new", serviceId: value.slice(2) };
  if (value === "keep") return { kind: "keep" };
  return before.kind === "external" ? before : { kind: "external", values: {} };
}

/** Where the service takes what it needs from. */
export function SourceField({
  need,
  source,
  onChange,
  instances,
  catalog,
  self,
  keepable,
  externalOnly,
  showProblem,
}: {
  need: ServiceRequireDef;
  source: SourceChoice;
  onChange: (source: SourceChoice) => void;
  instances: ServiceInstanceView[];
  catalog: ServiceCatalogItem[];
  /** The service being edited: it cannot feed itself. */
  self?: string;
  /** It already uses values typed by hand, which stay as they are. */
  keepable?: boolean;
  /** Installed by hand: Sowel fills nothing. */
  externalOnly?: boolean;
  showProblem: boolean;
}) {
  const { t } = useTranslation();
  const id = `service-source-${need.capability}`;
  const providers = instances.filter((i) => i.id !== self && i.provides.includes(need.capability));
  const installable = providersOf(need.capability, catalog).filter(
    (s) => s.compatible && (s.manifest.multiple || !instances.some((i) => i.serviceId === s.id)),
  );
  return (
    <div>
      <label htmlFor={id} className={labelCls}>
        {t("services.form.source", { name: sourceName(need.capability, catalog) })}
      </label>
      {!externalOnly && (
        <select
          id={id}
          value={encode(source)}
          onChange={(e) => onChange(decode(e.target.value, source))}
          className={`w-full ${inputCls}`}
        >
          {keepable && <option value="keep">{t("services.form.sourceKeep")}</option>}
          {providers.map((i) => (
            <option key={i.id} value={`i:${i.id}`}>
              {t("services.form.sourceManaged", { name: i.name })}
            </option>
          ))}
          {/* Along the way, for a first install only: an edit has nothing to wait for. */}
          {self === undefined &&
            installable.map((s) => (
              <option key={s.id} value={`n:${s.id}`}>
                {t("services.form.sourceNew", { name: s.name })}
              </option>
            ))}
          <option value="external">{t("services.form.sourceExternal")}</option>
        </select>
      )}
      {source.kind === "external" && (
        <div className="mt-3 pl-3 border-l-2 border-border space-y-3">
          {need.fields.map((field) => {
            const value = source.values[field.key] ?? "";
            return (
              <TextField
                key={field.key}
                id={`${id}-${field.key}`}
                label={localized(field.label)}
                value={value}
                secret={field.secret}
                problem={
                  showProblem && field.required && value.trim() === ""
                    ? t("services.form.required")
                    : undefined
                }
                onChange={(next) =>
                  onChange({ kind: "external", values: { ...source.values, [field.key]: next } })
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
