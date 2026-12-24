import type {
  CapabilityField,
  CapabilityInfo,
  ExternalService,
  IntegrationInfo,
  IntegrationSource,
  PluginRequirement,
  ServiceCatalogItem,
  ServiceInstanceView,
  SetupSource,
} from "../../types";
import { providersOf, type InputValues } from "../../lib/service-form";

// Spec 243 — which services an integration needs, where each may come from, and
// which to install. Everything comes from declarations: no service is named here.

export interface House {
  integrations: IntegrationInfo[];
  instances: ServiceInstanceView[];
  services: ServiceCatalogItem[];
  externals: ExternalService[];
  capabilities: Record<string, CapabilityInfo>;
  /** Sowel can run services on this machine. */
  canInstall: boolean;
  /** Why not, as a key of the locales. */
  blocked?: string | null;
}

export type NeedChoice =
  | { kind: "instance"; instanceIds: string[] }
  | { kind: "new"; serviceId: string }
  /** `key`: one in use, taken as it is. Without: typed. */
  | { kind: "external"; key?: string; values: Record<string, string> }
  | { kind: "none" };

export interface Need {
  capability: string;
  optional: boolean;
  /** The integration asks for it itself, not only one of its services. */
  direct: boolean;
  /**
   * A service that runs elsewhere already uses one: that very one is needed, a
   * new install would be of no use.
   */
  sharedWith: string | null;
  choice: NeedChoice;
}

type Asked = Pick<PluginRequirement, "capability" | "optional">;

export const installable = (capability: string, house: House): ServiceCatalogItem[] =>
  providersOf(capability, house.services).filter(
    (s) =>
      house.canInstall &&
      s.compatible &&
      (s.manifest.multiple || !house.instances.some((i) => i.serviceId === s.id)),
  );

/** The sources in use for a capability, the most used first. */
export function sourcesInUse(capability: string, house: House): NeedChoice[] {
  const users = (test: (s: IntegrationSource) => boolean) =>
    house.integrations.filter((i) => i.sources?.some((s) => s.capability === capability && test(s)))
      .length;
  return [
    ...house.instances
      .filter((i) => i.provides.includes(capability))
      .map((i) => ({
        choice: { kind: "instance", instanceIds: [i.id] } as NeedChoice,
        users: users((s) => s.instances.includes(i.id)),
      })),
    ...house.externals
      .filter((e) => e.capability === capability)
      .map((e) => ({
        choice: { kind: "external", key: e.key, values: e.values } as NeedChoice,
        users: e.integrations.length,
      })),
  ]
    .sort((a, b) => b.users - a.users)
    .map((s) => s.choice);
}

/** What is there first, then a service to install, then the admin's own. */
function defaultChoice(capability: string, optional: boolean, house: House): NeedChoice {
  const [used] = sourcesInUse(capability, house);
  if (used) return used;
  if (optional) return { kind: "none" };
  const [service] = installable(capability, house);
  return service ? { kind: "new", serviceId: service.id } : { kind: "external", values: {} };
}

/** A choice made earlier no longer holds once its service was installed, or left. */
function stillValid(choice: NeedChoice, capability: string, house: House): boolean {
  switch (choice.kind) {
    case "instance":
      return choice.instanceIds.every((id) => house.instances.some((i) => i.id === id));
    case "new":
      return installable(capability, house).some((s) => s.id === choice.serviceId);
    case "external":
      return !choice.key || house.externals.some((e) => e.key === choice.key);
    case "none":
      return true;
  }
}

/** One chosen to be installed, and that now is: that one, whatever else is in use. */
function installedSince(choice: NeedChoice | undefined, house: House): NeedChoice | undefined {
  if (choice?.kind !== "new") return choice;
  const service = house.services.find((s) => s.id === choice.serviceId);
  const made = house.instances.find((i) => i.serviceId === choice.serviceId);
  return made && service && !service.manifest.multiple
    ? { kind: "instance", instanceIds: [made.id] }
    : choice;
}

/** Where an installed integration takes its services from, as choices of the form. */
export function currentChoices(
  integration: IntegrationInfo | undefined,
  house: House,
): Record<string, NeedChoice> {
  const found: Record<string, NeedChoice> = {};
  for (const source of integration?.sources ?? []) {
    const external = house.externals.find((e) => e.key === source.external);
    if (source.instances.length > 0) {
      found[source.capability] = { kind: "instance", instanceIds: source.instances };
    } else if (external) {
      found[source.capability] = { kind: "external", key: external.key, values: external.values };
    }
  }
  return found;
}

/** A choice already made, as the server takes it. */
export function sourceOf(choice: NeedChoice): SetupSource {
  if (choice.kind !== "external") return choice;
  return choice.key
    ? { kind: "external", key: choice.key }
    : { kind: "external", values: trimmed(choice.values) };
}

/** What a form was sent with, for one opened again to start from it. */
export function choicesOf(
  sources: Record<string, SetupSource>,
  house: Pick<House, "externals">,
): {
  chosen: Record<string, NeedChoice>;
  answers: Record<string, InputValues>;
  kept: Record<string, string>;
} {
  const chosen: Record<string, NeedChoice> = {};
  const answers: Record<string, InputValues> = {};
  const kept: Record<string, string> = {};
  for (const [capability, source] of Object.entries(sources)) {
    switch (source.kind) {
      case "instance":
        chosen[capability] = { kind: "instance", instanceIds: source.instanceIds };
        break;
      case "new":
        chosen[capability] = { kind: "new", serviceId: source.serviceId };
        if (source.inputs) answers[source.serviceId] = source.inputs;
        if (source.keptData) kept[source.serviceId] = source.keptData;
        break;
      case "external": {
        const key = "key" in source ? source.key : undefined;
        const values = "values" in source ? source.values : undefined;
        chosen[capability] = {
          kind: "external",
          ...(key ? { key } : {}),
          values: values ?? house.externals.find((e) => e.key === key)?.values ?? {},
        };
        break;
      }
      case "none":
        chosen[capability] = source;
    }
  }
  return { chosen, answers, kept };
}

/**
 * What an integration needs, and what the services chosen for it need, each
 * once. A service comes before those it relies on.
 */
export function resolveNeeds(
  requires: PluginRequirement[],
  chosen: Record<string, NeedChoice>,
  house: House,
): Need[] {
  const found = new Map<string, Need & { depth: number; next: string[] }>();
  const visit = (
    asked: Asked,
    depth: number,
    direct: boolean,
    sharedWith: string | null,
    path: string[],
  ) => {
    const { capability } = asked;
    if (path.includes(capability)) return;
    const before = found.get(capability);
    const optional = (before?.optional ?? true) && asked.optional === true;
    const shared = before?.sharedWith ?? sharedWith;
    const wanted = installedSince(chosen[capability], house);
    const holds = wanted !== undefined && stillValid(wanted, capability, house);
    let choice = holds ? wanted : defaultChoice(capability, optional, house);
    // Only the admin knows which one the service elsewhere goes through.
    if (!holds && shared && choice.kind !== "none") choice = { kind: "external", values: {} };
    if (choice.kind === "none" && !optional) choice = defaultChoice(capability, false, house);
    if (choice.kind === "new" && shared) choice = { kind: "external", values: {} };
    const { kind } = choice;
    const service =
      choice.kind === "new"
        ? house.services.find((s) => s.id === choice.serviceId)
        : kind === "external"
          ? providersOf(capability, house.services)[0]
          : undefined;
    // What a service elsewhere uses matters only if the integration uses it too.
    const next = (service?.manifest.requires ?? []).filter(
      (n) => kind === "new" || requires.some((r) => r.capability === n.capability),
    );
    found.set(capability, {
      capability,
      optional,
      direct: (before?.direct ?? false) || direct,
      sharedWith: shared,
      choice,
      depth: Math.max(before?.depth ?? 0, depth),
      next: next.map((n) => n.capability),
    });
    for (const n of next) {
      const from = kind === "external" ? service!.name : null;
      visit(n, depth + 1, false, from, [...path, capability]);
    }
  };
  for (const need of requires) visit(need, 0, true, null, []);
  // A service may have brought a need, then given way to one elsewhere.
  const reached = new Set<string>();
  const reach = (capability: string) => {
    if (reached.has(capability)) return;
    reached.add(capability);
    found.get(capability)?.next.forEach(reach);
  };
  requires.forEach((r) => reach(r.capability));
  return [...found.values()]
    .filter((n) => reached.has(n.capability))
    .sort((a, b) => a.depth - b.depth)
    .map(({ capability, optional, direct, sharedWith, choice }) => ({
      capability,
      optional,
      direct,
      sharedWith,
      choice,
    }));
}

/** The services to install, once each, even when one meets two needs. */
export function toInstall(needs: Need[], services: ServiceCatalogItem[]): ServiceCatalogItem[] {
  const ids = new Set(needs.flatMap((n) => (n.choice.kind === "new" ? [n.choice.serviceId] : [])));
  return [...ids].flatMap((id) => services.find((s) => s.id === id) ?? []);
}

/** The input that opens a service to the devices of the house, when they reach it themselves. */
export function doorOf(
  capability: string,
  serviceId: string,
  house: Pick<House, "capabilities" | "services">,
): string | null {
  if (!house.capabilities[capability]?.deviceAccess?.[serviceId]) return null;
  const service = house.services.find((s) => s.id === serviceId);
  return service?.manifest.ports?.find((p) => p.publish)?.publish?.input ?? null;
}

/** The port a service opens to the devices of the house, and what they sign in with. */
export function deviceAccessOf(
  service: ServiceInstanceView,
  house: Pick<House, "capabilities" | "services">,
) {
  for (const capability of service.provides) {
    const access = house.capabilities[capability]?.deviceAccess?.[service.serviceId];
    const door = doorOf(capability, service.serviceId, house);
    const port = house.services
      .find((s) => s.id === service.serviceId)
      ?.manifest.ports?.find((p) => p.publish)?.publish?.hostPort;
    if (access && door && port)
      return { ...access, port, door, open: service.inputs[door] === true };
  }
  return null;
}

/** The choices of the form, as the server takes them. */
export function setupSources(
  needs: Need[],
  house: House,
  options: {
    answers: Record<string, InputValues>;
    kept: Record<string, string>;
    /** Its devices reach the service from the home network. */
    push: boolean;
  },
): Record<string, SetupSource> {
  const { answers, kept, push } = options;
  return Object.fromEntries(
    needs.map(({ capability, choice, direct }): [string, SetupSource] => {
      const open = (serviceId: string): InputValues => {
        const door = push && direct ? doorOf(capability, serviceId, house) : null;
        return door ? { [door]: true } : {};
      };
      switch (choice.kind) {
        case "instance": {
          const instance = house.instances.find((i) => i.id === choice.instanceIds[0]);
          const inputs = instance ? open(instance.serviceId) : {};
          const changed = Object.entries(inputs).some(([k, v]) => instance!.inputs[k] !== v);
          return [capability, { ...choice, ...(changed ? { inputs } : {}) }];
        }
        case "new": {
          const { serviceId } = choice;
          return [
            capability,
            {
              ...choice,
              inputs: { ...answers[serviceId], ...open(serviceId) },
              ...(kept[serviceId] ? { keptData: kept[serviceId] } : {}),
            },
          ];
        }
        case "external":
          return [capability, sourceOf(choice)];
        case "none":
          return [capability, choice];
      }
    }),
  );
}

const trimmed = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]));

/** What to type for a service that runs elsewhere. */
export function externalFields(
  capability: string,
  requires: PluginRequirement[],
  house: Pick<House, "capabilities" | "services">,
): CapabilityField[] {
  const known = house.capabilities[capability]?.fields;
  if (known) return known;
  const asked = house.services
    .flatMap((s) => s.manifest.requires)
    .find((r) => r.capability === capability);
  if (asked) return asked.fields;
  // Nothing describes it: its own keys, better than no form.
  const settings = requires.find((r) => r.capability === capability)?.settings ?? {};
  return Object.keys(settings).map((key) => ({ key, label: { en: key, fr: key }, required: true }));
}

/** Two choices that come to the same service. */
export function sameSource(a: NeedChoice | undefined, b: NeedChoice): boolean {
  if (!a || a.kind !== b.kind) return false;
  if (a.kind === "instance" && b.kind === "instance") {
    return a.instanceIds.join() === b.instanceIds.join();
  }
  if (a.kind === "external" && b.kind === "external") return !!a.key && a.key === b.key;
  return a.kind === "none";
}

/** The other integrations that take a capability from where this one does. */
export function fellowUsers(
  integration: IntegrationInfo,
  capability: string,
  integrations: IntegrationInfo[],
): string[] {
  const of = (i: IntegrationInfo) => i.sources?.find((s) => s.capability === capability);
  const mine = of(integration);
  if (!mine) return [];
  return integrations
    .filter((other) => {
      const theirs = other.id === integration.id ? undefined : of(other);
      if (!theirs) return false;
      return mine.external !== null
        ? theirs.external === mine.external
        : theirs.instances.some((id) => mine.instances.includes(id));
    })
    .map((i) => i.id);
}

/**
 * The services nothing would use any more without this integration, in the order
 * to remove them: one before those it relies on.
 */
export function orphansAfter(
  integrationId: string,
  instances: ServiceInstanceView[],
): ServiceInstanceView[] {
  const orphans: ServiceInstanceView[] = [];
  const left = (id: string) => orphans.some((o) => o.id === id);
  for (;;) {
    const next = instances.find(
      (i) =>
        !left(i.id) &&
        (i.plugins.includes(integrationId) || i.usedBy.some(left)) &&
        i.plugins.every((p) => p === integrationId) &&
        i.usedBy.every(left),
    );
    if (!next) return orphans;
    orphans.push(next);
  }
}

/** The port an address leaves out, when it is the usual one. */
const USUAL_PORTS: Record<string, string> = { "mqtt:": "1883", "http:": "80", "ws:": "80" };

/** An address only the machine itself understands: a device needs its place on the network. */
export const isThisMachine = (host: string) =>
  /^(localhost|127(\.\d+){3}|\[::1\]|host\.docker\.internal)$/i.test(host);

/**
 * The host and port a device's own settings ask for, out of an address typed as a URL. Null when
 * taking it apart would lose something: a path, an encrypted link, or an address that is no URL.
 */
export function serverOf(value: string): { host: string; port: string } | null {
  if (!/^[a-z]+:\/\//i.test(value) || !URL.canParse(value)) return null;
  const { hostname, port, pathname, protocol } = new URL(value);
  if (!hostname || pathname.replace("/", "") || protocol.endsWith("s:")) return null;
  return { host: hostname, port: port || (USUAL_PORTS[protocol] ?? "") };
}
