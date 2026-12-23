import { describe, expect, it } from "vitest";
import type {
  ExternalService,
  IntegrationInfo,
  IntegrationSource,
  PluginRequirement,
  ServiceCatalogItem,
  ServiceInstanceView,
} from "../../types";
import {
  currentChoices,
  externalFields,
  fellowUsers,
  orphansAfter,
  resolveNeeds,
  isThisMachine,
  serverOf,
  setupSources,
  toInstall,
  type House,
  type NeedChoice,
} from "./needs";

// Names that do not exist: nothing here may know the real services (FR13).
const service = (id: string, provides: string, requires: string[] = [], multiple = false) =>
  ({
    id,
    name: id.toUpperCase(),
    compatible: true,
    manifest: {
      multiple,
      inputs: [],
      ports: [{ port: 1, protocol: "tcp", publish: { input: "door", hostPort: 1 } }],
      provides: [{ capability: provides }],
      requires: requires.map((capability) => ({
        capability,
        fields: [{ key: "url", label: { fr: "Adresse", en: "Address" }, required: true }],
      })),
    },
  }) as unknown as ServiceCatalogItem;
const instance = (id: string, provides: string, plugins: string[] = [], usedBy: string[] = []) =>
  ({
    id,
    serviceId: id,
    name: id,
    provides: [provides],
    inputs: {},
    plugins,
    usedBy,
  }) as unknown as ServiceInstanceView;
const external = (
  key: string,
  capability: string,
  integrations: string[] = [],
): ExternalService => ({
  key,
  capability,
  values: { url: key },
  integrations,
  instances: [],
});
const integration = (id: string, sources: Partial<IntegrationSource>[]) =>
  ({
    id,
    sources: sources.map((s) => ({ instances: [], external: null, ...s })),
  }) as unknown as IntegrationInfo;

const services = [service("bus", "messages"), service("radio", "antenna", ["messages"], true)];
const house = (more: Partial<House> = {}): House => ({
  integrations: [],
  instances: [],
  services,
  externals: [],
  capabilities: {},
  canInstall: true,
  ...more,
});
const both: PluginRequirement[] = [
  { capability: "messages", settings: { url: "u" } },
  { capability: "antenna", settings: { zone: "z" } },
];
const names = (list: { capability: string }[]) => list.map((n) => n.capability);
const kinds = (list: { choice: NeedChoice }[]) => list.map((n) => n.choice.kind);
const typed: NeedChoice = { kind: "external", values: {} };

describe("resolveNeeds", () => {
  it("asks once for a service two others need, after the one that needs it", () => {
    const needs = resolveNeeds(both, {}, house());
    expect(names(needs)).toEqual(["antenna", "messages"]);
    expect(needs.map((n) => n.choice)).toEqual([
      { kind: "new", serviceId: "radio" },
      { kind: "new", serviceId: "bus" },
    ]);
  });

  it("brings what a service needs even when the integration does not name it", () => {
    const needs = resolveNeeds([both[1]], {}, house());
    expect(names(needs)).toEqual(["antenna", "messages"]);
    expect(needs[1].direct).toBe(false);
  });

  it("takes the source most integrations use, managed or not", () => {
    const instances = [instance("bus", "messages")];
    const externals = [external("nas", "messages", ["a", "b"])];
    const integrations = [integration("c", [{ capability: "messages", instances: ["bus"] }])];
    const choice = (h: House) => resolveNeeds([both[0]], {}, h)[0].choice;
    expect(choice(house({ instances, externals, integrations }))).toEqual({
      kind: "external",
      key: "nas",
      values: { url: "nas" },
    });
    expect(choice(house({ instances }))).toEqual({ kind: "instance", instanceIds: ["bus"] });
  });

  it("does not install a new source for a service that runs elsewhere with its own", () => {
    const needs = resolveNeeds(both, { antenna: typed }, house());
    expect(needs[1]).toMatchObject({ sharedWith: "RADIO", choice: { kind: "external" } });
  });

  it("takes none in the house for a service elsewhere without asking which one it uses", () => {
    const there = house({ instances: [instance("bus", "messages")] });
    const typedNeed = resolveNeeds(both, { antenna: typed }, there)[1];
    expect(typedNeed).toMatchObject({ sharedWith: "RADIO", choice: typed });
    const answer: NeedChoice = { kind: "instance", instanceIds: ["bus"] };
    const told = resolveNeeds(both, { antenna: typed, messages: answer }, there)[1];
    expect(told).toMatchObject({ sharedWith: "RADIO", choice: answer });
  });

  it("leaves an optional need out until it is chosen, with what it would need", () => {
    const optional = [{ ...both[1], optional: true }];
    expect(kinds(resolveNeeds(optional, {}, house()))).toEqual(["none"]);
    const chosen: Record<string, NeedChoice> = { antenna: { kind: "new", serviceId: "radio" } };
    expect(names(resolveNeeds(optional, chosen, house()))).toEqual(["antenna", "messages"]);
  });

  it("asks for an address when no service offers it, and survives a loop", () => {
    expect(resolveNeeds([{ capability: "odd", settings: {} }], {}, house())[0].choice).toEqual(
      typed,
    );
    const loop = [service("a", "x", ["y"]), service("b", "y", ["x"])];
    const needs = resolveNeeds([{ capability: "x", settings: {} }], {}, house({ services: loop }));
    expect(names(needs)).toEqual(["x", "y"]);
  });

  it("keeps to the service just installed, whatever others use elsewhere", () => {
    const chosen: Record<string, NeedChoice> = { messages: { kind: "new", serviceId: "bus" } };
    const now = house({
      instances: [instance("bus", "messages")],
      externals: [external("nas", "messages", ["a"])],
    });
    expect(resolveNeeds([both[0]], chosen, now)[0].choice).toEqual({
      kind: "instance",
      instanceIds: ["bus"],
    });
  });

  it("drops a choice the house has outgrown", () => {
    const first: Record<string, NeedChoice> = { messages: { kind: "new", serviceId: "bus" } };
    const now = house({ instances: [instance("bus", "messages")] });
    expect(resolveNeeds([both[0]], first, now)[0].choice.kind).toBe("instance");
    const left: Record<string, NeedChoice> = {
      messages: { kind: "external", key: "gone", values: {} },
    };
    expect(resolveNeeds([both[0]], left, house())[0].choice.kind).toBe("new");
  });

  it("offers nothing to install when this machine cannot run services", () => {
    expect(kinds(resolveNeeds(both, {}, house({ canInstall: false })))).toEqual([
      "external",
      "external",
    ]);
  });

  it("installs once a service that answers two needs", () => {
    const combo = service("combo", "messages");
    combo.manifest.provides.push({ capability: "antenna" });
    const needs = resolveNeeds(both, {}, house({ services: [combo] }));
    expect(toInstall(needs, [combo]).map((s) => s.id)).toEqual(["combo"]);
  });

  it("forgets what a service brought once it is replaced, whatever the order", () => {
    const all = [...services, service("gate", "door", ["antenna"])];
    const door = { capability: "door", settings: {} };
    for (const requires of [
      [door, both[1]],
      [both[1], door],
    ]) {
      const needs = resolveNeeds(requires, { antenna: typed }, house({ services: all }));
      expect(names(needs).sort()).toEqual(["antenna", "door"]);
    }
  });
});

describe("setupSources", () => {
  const capabilities = {
    messages: {
      label: { en: "", fr: "" },
      fields: [],
      deviceAccess: { bus: { username: "u", secret: "s" } },
    },
  };
  const options = { answers: {}, kept: {}, push: true };

  it("opens the service to devices that reach it themselves, new or installed", () => {
    const fresh = house({ capabilities });
    expect(setupSources(resolveNeeds([both[0]], {}, fresh), fresh, options)).toEqual({
      messages: { kind: "new", serviceId: "bus", inputs: { door: true } },
    });
    const there = house({ capabilities, instances: [instance("bus", "messages")] });
    const needs = resolveNeeds([both[0]], {}, there);
    expect(setupSources(needs, there, options).messages).toMatchObject({ inputs: { door: true } });
    expect(setupSources(needs, there, { ...options, push: false }).messages).not.toHaveProperty(
      "inputs",
    );
    there.instances[0].inputs = { door: true };
    expect(setupSources(needs, there, options).messages).not.toHaveProperty("inputs");
  });

  it("gives an external in use by its key, never its values, and the kept data", () => {
    const h = house({ externals: [external("nas", "messages")] });
    expect(setupSources(resolveNeeds([both[0]], {}, h), h, options).messages).toEqual({
      kind: "external",
      key: "nas",
    });
    const kept = { ...options, push: false, kept: { bus: "sowel-bus" } };
    expect(setupSources(resolveNeeds([both[0]], {}, house()), house(), kept).messages).toEqual({
      kind: "new",
      serviceId: "bus",
      inputs: {},
      keptData: "sowel-bus",
    });
  });
});

describe("externalFields", () => {
  it("uses the capability, then a service that asks it, then the integration's own keys", () => {
    const fields = [{ key: "host", label: { en: "Host", fr: "Hôte" } }];
    const known = house({ capabilities: { messages: { label: { en: "", fr: "" }, fields } } });
    expect(externalFields("messages", both, known)).toBe(fields);
    expect(externalFields("messages", both, house())[0].label.fr).toBe("Adresse");
    expect(externalFields("antenna", both, house()).map((f) => f.key)).toEqual(["zone"]);
  });
});

describe("the integrations of a source", () => {
  const list = [
    integration("a", [{ capability: "messages", external: "nas" }]),
    integration("b", [{ capability: "messages", external: "nas" }]),
    integration("c", [{ capability: "messages", instances: ["bus"] }]),
    integration("d", [{ capability: "messages" }]),
  ];

  it("names those that use the same one, and nobody for one not set", () => {
    expect(fellowUsers(list[0], "messages", list)).toEqual(["b"]);
    expect(fellowUsers(list[2], "messages", list)).toEqual([]);
    expect(fellowUsers(list[3], "messages", list)).toEqual([]);
  });

  it("starts the form from the current source", () => {
    const h = house({ externals: [external("nas", "messages")], integrations: list });
    expect(currentChoices(list[0], h)).toEqual({
      messages: { kind: "external", key: "nas", values: { url: "nas" } },
    });
    expect(currentChoices(list[3], h)).toEqual({});
  });
});

describe("orphansAfter", () => {
  it("removes the user before the source, and keeps what others use", () => {
    const radio = instance("radio", "antenna", ["one"]);
    const alone = instance("bus", "messages", ["one"], ["radio"]);
    expect(orphansAfter("one", [alone, radio]).map((i) => i.id)).toEqual(["radio", "bus"]);
    const used = instance("bus", "messages", ["one", "two"], ["radio"]);
    expect(orphansAfter("one", [used, radio]).map((i) => i.id)).toEqual(["radio"]);
    expect(orphansAfter("other", [alone, radio])).toEqual([]);
  });
});

describe("serverOf", () => {
  it("gives the host and port a device asks for", () => {
    expect(serverOf("mqtt://nas.local:1883")).toEqual({ host: "nas.local", port: "1883" });
    expect(serverOf("mqtt://192.168.1.5")).toEqual({ host: "192.168.1.5", port: "1883" });
    expect(serverOf("odd://192.168.1.5")).toEqual({ host: "192.168.1.5", port: "" });
  });

  it("knows the names only this machine understands", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]", "host.docker.internal"]) {
      expect(isThisMachine(host)).toBe(true);
    }
    for (const host of ["nas", "nas.local", "192.168.1.5"]) expect(isThisMachine(host)).toBe(false);
  });

  it("leaves alone an address it would cut something from", () => {
    expect(serverOf("mqtts://nas.local:8883")).toBeNull();
    expect(serverOf("ws://nas.local:9001/mqtt")).toBeNull();
    expect(serverOf("zigbee2mqtt")).toBeNull();
    expect(serverOf("nas.local:1883")).toBeNull();
  });
});
