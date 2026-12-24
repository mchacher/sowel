import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, CircleCheck } from "lucide-react";
import type { PluginRequirement, ServiceCatalogItem, ServiceInputDef } from "../../types";
import { inputProblem, providersOf, withDevice } from "../../lib/service-form";
import { localized } from "../../lib/service-text";
import { PluginIcon } from "../plugins/PluginIcon";
import { btnLink, Notice } from "../services/ServiceBits";
import { InputField, TextField } from "../services/ServiceForm";
import { KeptDataChoice } from "../services/ServicePanel";
import { ProbeDoubt } from "./ProbeDoubt";
import { externalFields, installable, sourcesInUse, type House, type Need } from "./needs";
import { CATALOGUE } from "./paths";
import { capabilityName } from "./texts";
import type { NeedsForm } from "./useNeedsForm";

/** Each service an integration needs: the one there, one to install, or the admin's own. */
export function NeedsFields({
  form,
  requires,
  house,
  open,
  adding = false,
  onInsist,
}: {
  form: NeedsForm;
  requires: PluginRequirement[];
  house: House;
  /** Capability whose choices show at once: the one being changed. */
  open?: string;
  /** One more service for `open`: what it asks, and no other choice. */
  adding?: boolean;
  onInsist: () => void;
}) {
  const { t } = useTranslation();
  const asked = new Set<string>();
  // Changing one, the others show only if the change brings them.
  const shown = ({ capability, choice, sharedWith }: Need) =>
    !open ||
    capability === open ||
    sharedWith !== null ||
    choice.kind === "new" ||
    (choice.kind === "external" && !choice.key);
  const mustType = form.needs.some(
    (n) => shown(n) && n.choice.kind === "external" && !n.choice.key,
  );
  return (
    <div className="space-y-4">
      {house.blocked && mustType && (
        <Notice kind="info" title={t(`services.unavailable.${house.blocked}`)}>
          {t("connections.need.typeYours")}{" "}
          {house.blocked !== "shadow" && (
            <Link to={CATALOGUE} className="text-primary hover:underline">
              {t("connections.need.byHand")}
            </Link>
          )}
        </Notice>
      )}
      <ul className="card divide-y divide-border-light">
        {form.needs.filter(shown).map((need) => {
          // One service that meets two needs is asked once.
          if (need.choice.kind === "new") {
            if (asked.has(need.choice.serviceId)) return null;
            asked.add(need.choice.serviceId);
          }
          return (
            <NeedCard
              key={need.capability}
              need={need}
              form={form}
              requires={requires}
              house={house}
              open={need.capability === open}
              adding={adding && need.capability === open}
            />
          );
        })}
      </ul>
      {form.fresh.map(
        (s) =>
          form.kept[s.id] && (
            <div key={s.id}>
              <p className="mb-2 text-small text-text">
                {t("connections.kept.intro", { name: s.name })}
              </p>
              <KeptDataChoice
                name={`kept-${s.id}`}
                kept={form.kept[s.id]}
                choice={form.keptChoice[s.id] ?? null}
                onChange={(choice) => form.decideKept(s.id, choice)}
                missing={form.tried && !form.keptChoice[s.id]}
              />
            </div>
          ),
      )}
      {form.doubt && <ProbeDoubt {...form.doubt} house={house} onInsist={onInsist} />}
    </div>
  );
}

function NeedCard({
  need,
  form,
  requires,
  house,
  open,
  adding,
}: {
  need: Need;
  form: NeedsForm;
  requires: PluginRequirement[];
  house: House;
  open: boolean;
  adding: boolean;
}) {
  const { t } = useTranslation();
  const { capability, choice } = need;
  const [changing, setChanging] = useState(open);
  const there = sourcesInUse(capability, house);
  const offers = need.sharedWith ? [] : installable(capability, house);
  const any = providersOf(capability, house.services)[0];
  const label = capabilityName(capability, house);

  const nameOf = (source: Need["choice"]): string => {
    if (source.kind === "instance") {
      return source.instanceIds
        .map((id) => house.instances.find((i) => i.id === id)?.name ?? id)
        .join(", ");
    }
    if (source.kind !== "external") return label;
    const [address = label, ...rest] = Object.values(source.values).filter(Boolean);
    // Two accounts of one service: the address alone would not tell them apart.
    const twice =
      there.filter((s) => s.kind === "external" && Object.values(s.values)[0] === address).length >
      1;
    return twice && rest.length > 0 ? `${address} (${rest.join(", ")})` : address;
  };
  const shared = need.sharedWith && (
    <p className="mt-1 text-small text-text-secondary">
      {t("connections.need.sharedWith", { name: need.sharedWith })}
    </p>
  );
  const isThere = choice.kind === "instance" || (choice.kind === "external" && !!choice.key);
  if (isThere && !changing) {
    return (
      <li className="flex items-start gap-3 px-4 py-3">
        <CircleCheck size={18} strokeWidth={1.5} className="text-success mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 className="text-body font-semibold text-text break-words">
            {choice.kind === "instance" ? nameOf(choice) : label}
          </h3>
          <p className="text-small text-text-secondary break-words">
            {choice.kind === "instance"
              ? t("connections.need.installed")
              : t("connections.need.elsewhere", { address: nameOf(choice) })}
          </p>
          {shared}
        </div>
        <button
          type="button"
          className={btnLink}
          aria-label={t("connections.change.title", { name: label })}
          onClick={() => setChanging(true)}
        >
          {t("connections.change.action")}
        </button>
      </li>
    );
  }

  if (adding) {
    return (
      <li className="px-4 py-3">
        {form.fresh.map(
          (s) =>
            choice.kind === "new" &&
            s.id === choice.serviceId && <ServiceInputs key={s.id} service={s} form={form} />,
        )}
      </li>
    );
  }

  const fields = externalFields(capability, requires, house);
  const typed = choice.kind === "external" && !choice.key ? choice.values : {};
  const choose = (next: Need["choice"]) => form.choose(capability, next);
  // The value the service usually has, when the catalogue gives one.
  const usual = Object.fromEntries(
    fields.flatMap((f) => {
      const value = any?.manifest.inputs.find((i) => i.key === f.key)?.default;
      return typeof value === "string" ? [[f.key, value]] : [];
    }),
  );
  const address = (
    <div className="space-y-3">
      {fields.map((f) => (
        <TextField
          key={f.key}
          id={`${capability}-${f.key}`}
          label={
            f.required
              ? localized(f.label)
              : `${localized(f.label)} ${t("connections.form.optional")}`
          }
          placeholder={f.placeholder}
          value={typed[f.key] ?? ""}
          secret={f.secret}
          problem={
            form.tried && f.required && !typed[f.key]?.trim()
              ? t("services.form.required")
              : undefined
          }
          onChange={(value) => choose({ kind: "external", values: { ...typed, [f.key]: value } })}
        />
      ))}
    </div>
  );
  const only = there.length + offers.length === 0 && !need.optional;
  const isChosen = (source: Need["choice"]) =>
    choice.kind === source.kind &&
    (source.kind === "instance"
      ? choice.kind === "instance" && choice.instanceIds.includes(source.instanceIds[0])
      : choice.kind === "external" && source.kind === "external" && choice.key === source.key);

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <PluginIcon
          name={any?.icon ?? "Plug"}
          size={18}
          strokeWidth={1.5}
          className="text-text-secondary mt-0.5 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <h3 className="text-body font-semibold text-text">
            {offers.length === 1 && !open ? offers[0].name : label}
          </h3>
          {any && !open && (
            <p className="text-small text-text-secondary">{localized(any.description)}</p>
          )}
          {shared}
        </div>
      </div>
      <div className="mt-2 sm:pl-[30px]" role={only ? undefined : "radiogroup"} aria-label={label}>
        {only ? (
          address
        ) : (
          <>
            {there.map((source) => (
              <Choice
                key={source.kind === "external" ? source.key : nameOf(source)}
                name={capability}
                checked={isChosen(source)}
                onChange={() => choose(source)}
                label={t(`connections.need.use.${source.kind}`, { name: nameOf(source) })}
              />
            ))}
            {offers.map((s) => (
              <Choice
                key={s.id}
                name={capability}
                checked={choice.kind === "new" && choice.serviceId === s.id}
                onChange={() => choose({ kind: "new", serviceId: s.id })}
                label={
                  house.instances.some((i) => i.serviceId === s.id)
                    ? t("connections.need.installAnother", { name: s.name })
                    : t("connections.need.install", { name: s.name })
                }
              >
                <ServiceInputs service={s} form={form} />
              </Choice>
            ))}
            <Choice
              name={capability}
              checked={choice.kind === "external" && !choice.key}
              onChange={() => choose({ kind: "external", values: usual })}
              label={t("connections.need.mine")}
            >
              {address}
            </Choice>
            {need.optional && (
              <Choice
                name={capability}
                checked={choice.kind === "none"}
                onChange={() => choose({ kind: "none" })}
                label={t("connections.need.without")}
              />
            )}
          </>
        )}
      </div>
    </li>
  );
}

/** What a service asks: whatever has a good value already stays folded. */
function ServiceInputs({ service, form }: { service: ServiceCatalogItem; form: NeedsForm }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { inputs } = service.manifest;
  const { devices, tried } = form;
  const values = form.answersOf(service);
  // What the chosen dongle says of itself is no longer a question.
  const device = devices?.find((d) => inputs.some((i) => values[i.key] === d.path));
  const told = Object.keys(withDevice(inputs, {}, device));
  const folded = (i: ServiceInputDef) => i.default !== undefined || told.includes(i.key);
  const more = inputs.filter(folded);
  const shown = open || (tried && more.some((i) => inputProblem(i, values[i.key]) !== null));
  const Chevron = shown ? ChevronDown : ChevronRight;
  const field = (input: ServiceInputDef) => (
    <InputField
      key={input.key}
      scope={service.id}
      input={input}
      value={values[input.key]}
      showProblem={tried}
      devices={devices}
      noDevice={t("connections.need.noDongle")}
      onChange={(value) => {
        const found = devices?.find((d) => input.type === "serial" && d.path === value);
        form.answer(service.id, withDevice(inputs, { ...values, [input.key]: value }, found));
      }}
    />
  );
  if (inputs.length === 0) return null;
  return (
    <div className="space-y-3">
      {inputs.filter((i) => !folded(i)).map(field)}
      {more.length > 0 && (
        <button
          type="button"
          aria-expanded={shown}
          className={`${btnLink} inline-flex items-center gap-1.5`}
          onClick={() => setOpen(!open)}
        >
          <Chevron size={14} strokeWidth={1.5} />
          {t("services.form.advanced")}
        </button>
      )}
      {shown && more.map(field)}
    </div>
  );
}

function Choice({
  name,
  checked,
  onChange,
  label,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  label: string;
  children?: ReactNode;
}) {
  return (
    <div className="py-1.5">
      <label className="flex items-start gap-2.5 cursor-pointer text-body text-text">
        <input
          type="radio"
          name={`need-${name}`}
          className="mt-1 accent-primary-fill shrink-0"
          checked={checked}
          onChange={onChange}
        />
        <span className="min-w-0 break-words">{label}</span>
      </label>
      {checked && children && <div className="pl-6 pt-2 pb-1 empty:hidden">{children}</div>}
    </div>
  );
}
