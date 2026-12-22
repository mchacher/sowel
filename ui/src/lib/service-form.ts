import type {
  SerialDevice,
  ServiceCatalogItem,
  ServiceFormDef,
  ServiceInputDef,
  ServiceInputValue,
  ServiceInstanceView,
  ServiceRequireDef,
} from "../types";

// Spec 238 — the rules of a service's form, apart from its drawing.

export type InputValues = Record<string, ServiceInputValue>;

/** Where a form takes a capability from. `new`: installed first, along the way. */
export type SourceChoice =
  | { kind: "instance"; instanceId: string }
  | { kind: "new"; serviceId: string }
  | { kind: "external"; values: Record<string, string> }
  /** The values typed before, which the server does not give back. */
  | { kind: "keep" };

/** `base`, or `base` followed by the first number that makes it free. */
function firstFree(base: string, taken: string[], join: string): string {
  const used = new Set(taken.map((v) => v.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  let n = 2;
  while (used.has(`${base}${join}${n}`.toLowerCase())) n++;
  return `${base}${join}${n}`;
}

export const freeName = (base: string, instances: ServiceInstanceView[]): string =>
  firstFree(
    base,
    instances.map((i) => i.name),
    " ",
  );

/** What the form starts from: what is set, or defaults nobody else uses. */
export function initialValues(
  serviceId: string,
  inputs: ServiceInputDef[],
  current: InputValues,
  instances: ServiceInstanceView[],
): InputValues {
  const others = instances.filter((i) => i.serviceId === serviceId);
  return Object.fromEntries(
    inputs.map((input) => {
      if (current[input.key] !== undefined) return [input.key, current[input.key]];
      const value = input.default ?? (input.type === "toggle" ? false : "");
      const free =
        input.unique && typeof value === "string" && value !== ""
          ? firstFree(
              value,
              others.map((i) => String(i.inputs[input.key] ?? "")),
              "_",
            )
          : value;
      return [input.key, free];
    }),
  );
}

export type InputProblem = "required" | "invalid";

export function inputProblem(
  input: ServiceInputDef,
  value: ServiceInputValue | undefined,
): InputProblem | null {
  if (input.type === "toggle") return null;
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") return input.required ? "required" : null;
  if (input.type === "serial") {
    return /^\/dev\/serial\/by-id\/[^/]+$|^tcp:\/\/[^\s/:]+:\d+$/.test(text) ? null : "invalid";
  }
  return input.pattern && !new RegExp(`^(?:${input.pattern})$`).test(text) ? "invalid" : null;
}

/** A known USB dongle tells its adapter type: fill the choice that offers it. */
export function withDevice(
  inputs: ServiceInputDef[],
  values: InputValues,
  device: SerialDevice | undefined,
): InputValues {
  const adapter = device?.adapter;
  if (!adapter) return values;
  const choice = inputs.find(
    (i) => i.type === "choice" && i.options?.some((o) => o.value === adapter),
  );
  return choice ? { ...values, [choice.key]: adapter } : values;
}

export const providersOf = (capability: string, catalog: ServiceCatalogItem[]) =>
  catalog.filter((s) => s.manifest.provides.some((p) => p.capability === capability));

/** An installed service first, then one to install, then what the admin has. */
export function defaultSource(
  need: ServiceRequireDef,
  instances: ServiceInstanceView[],
  catalog: ServiceCatalogItem[],
): SourceChoice {
  const installed = instances.find((i) => i.provides.includes(need.capability));
  if (installed) return { kind: "instance", instanceId: installed.id };
  const service = providersOf(need.capability, catalog).find((s) => s.compatible);
  if (service) return { kind: "new", serviceId: service.id };
  return { kind: "external", values: {} };
}

export const sourceComplete = (need: ServiceRequireDef, source: SourceChoice): boolean =>
  source.kind !== "external" ||
  need.fields.every((f) => !f.required || (source.values[f.key] ?? "").trim() !== "");

/** What a new version asks that the instance has no value for. */
export function newQuestions(
  entry: ServiceCatalogItem,
  instance: ServiceInstanceView,
): ServiceFormDef {
  return {
    inputs: entry.manifest.inputs.filter(
      (i) => i.required && i.default === undefined && instance.inputs[i.key] === undefined,
    ),
    requires: entry.manifest.requires.filter((r) => !(r.capability in instance.requires)),
  };
}
