import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DONGLE, FakeDocker } from "../test-helpers/fake-docker.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { SettingsManager } from "../core/settings-manager.js";
import type {
  CapabilityInfo,
  EngineEvent,
  PluginManifest,
  ServiceCatalogEntry,
  SetupJob,
  SetupRequest,
  SourceChoice,
} from "../shared/types.js";
import type { DockerHost } from "./docker-host.js";
import type { ServiceCatalog } from "./service-catalog.js";
import { ServiceManager } from "./service-manager.js";
import { ServiceWiring } from "./service-wiring.js";
import { SetupRunner, type OfferedPackage } from "./setup-runner.js";
import { AuthService } from "../auth/auth-service.js";
import { MfaService } from "../auth/mfa-service.js";
import { UserManager } from "../auth/user-manager.js";

const logger = createLogger("silent").logger;
const read = (path: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../..", path), "utf-8"));
const shipped = read("services/registry.json") as ServiceCatalogEntry[];
const capabilities = read("services/capabilities.json") as Record<string, CapabilityInfo>;
const registry = read("plugins/registry.json") as PluginManifest[];

// A service and an integration nobody ever wrote (spec 243, AC12).
const lamp = structuredClone(shipped.find((e) => e.id === "zigbee2mqtt")!);
Object.assign(lamp, { id: "lamphub", name: "Lamp Hub" });
Object.assign(lamp.manifest, {
  multiple: false,
  preciousData: false,
  inputs: [{ key: "zone", type: "text", required: true, label: { en: "Zone", fr: "Zone" } }],
  requires: [],
  secrets: [],
  env: { ZONE: "{{inputs.zone}}" },
  ui: undefined,
  provides: [{ capability: "lamp-hub", values: { address: "http://{{instance.address.8080}}" } }],
});
const lamps = {
  id: "lamps",
  name: "Lamps",
  version: "1.0.0",
  type: "integration",
  settings: [
    { key: "hub", label: "Hub", type: "text", required: true },
    { key: "every", label: "Every", type: "number", required: false },
  ],
  requires: [{ capability: "lamp-hub", settings: { address: "hub" } }],
} as unknown as PluginManifest;

const newBroker: SourceChoice = { kind: "new", serviceId: "mosquitto" };
const newZ2m: SourceChoice = {
  kind: "new",
  serviceId: "zigbee2mqtt",
  inputs: { coordinator: DONGLE, adapter: "zstack" },
};
const nas = (over = {}): SourceChoice => ({
  kind: "external",
  values: { url: "mqtt://nas:1883", username: "me", password: "pw", ...over },
});

describe("SetupRunner (spec 243)", () => {
  let db: Database.Database;
  let docker: FakeDocker;
  let bus: EventBus;
  let events: EngineEvent[];
  let settings: SettingsManager;
  let manager: ServiceManager;
  let wiring: ServiceWiring;
  let runner: SetupRunner;
  let entries: ServiceCatalogEntry[];
  let manifests: PluginManifest[];
  let offered: OfferedPackage[];
  let load: Mock<(id: string) => Promise<void>>;
  let installPackage: Mock<(o: OfferedPackage, confirmed: boolean) => Promise<void>>;
  let dir: string;
  let integration: {
    isConfigured: () => boolean;
    start: () => Promise<void>;
    stop: () => Promise<void>;
  } | null;
  let paused: boolean;

  beforeEach(() => {
    db = createMigratedTestDb();
    docker = new FakeDocker();
    dir = mkdtempSync(join(tmpdir(), "sowel-setup-"));
    bus = new EventBus(logger);
    events = [];
    bus.on((e) => events.push(e));
    settings = new SettingsManager(db);
    entries = [...structuredClone(shipped), lamp];
    manifests = [
      ...["zigbee2mqtt", "tasmota", "shelly_mqtt"].map((id) => registry.find((e) => e.id === id)!),
      lamps,
    ];
    manager = new ServiceManager({
      db,
      docker: docker as unknown as DockerHost,
      catalog: {
        list: () => entries,
        get: (id: string) => entries.find((e) => e.id === id) ?? null,
        isCompatible: () => true,
      } as unknown as ServiceCatalog,
      eventBus: bus,
      logger,
      sowelId: "me",
      shadowMode: false,
      snapshotDir: join(dir, "snapshots"),
      restoreDir: join(dir, "restore"),
      healthPollMs: 1,
    });
    offered = [];
    installPackage = vi.fn(async (o) => {
      manifests.push(o.manifest);
    });
    integration = {
      isConfigured: () => true,
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
    };
    const integrationRegistry = { getById: () => (integration ?? undefined) as never };
    paused = false;
    wiring = new ServiceWiring({
      db,
      serviceManager: manager,
      settingsManager: settings,
      integrationRegistry,
      manifests: () => manifests,
      capabilities,
      eventBus: bus,
      logger,
    });
    manager.attachWiring(wiring);
    load = vi.fn(async () => {
      throw new Error("no such file");
    });
    runner = new SetupRunner({
      serviceManager: manager,
      wiring,
      settingsManager: settings,
      integrationRegistry,
      manifests: () => manifests,
      enabled: () => !paused,
      load,
      offered: (id) => offered.find((o) => o.manifest.id === id),
      installPackage,
      settingInfo: (_, key) => (key === "every" ? { min: 5 } : undefined),
      eventBus: bus,
      logger,
    });
  });
  afterEach(() => {
    manager.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const jobs = () =>
    events.flatMap((e) => (e.type === "service.setup.changed" && e.job ? [e.job] : []));
  /** Starts a setup, waits for its end, gives the job as last told. */
  const setup = async (id: string, request: SetupRequest): Promise<SetupJob> => {
    await runner.start(id, request);
    await vi.waitFor(() => expect(jobs().at(-1)?.status).not.toBe("running"), { interval: 2 });
    return jobs().at(-1)!;
  };
  const value = (id: string, key: string) => settings.get(`integration.${id}.${key}`);
  const instance = (serviceId: string) => manager.list().find((i) => i.serviceId === serviceId)!;
  const kinds = (job: SetupJob) => job.steps.map((s) => `${s.kind} ${s.status}`);

  it("installs the services in order, whatever the order of the request, then links and starts", async () => {
    const job = await setup("zigbee2mqtt", {
      sources: { zigbee2mqtt: newZ2m, "mqtt-broker": newBroker },
      settings: { battery_refresh_hours: "12" },
    });
    expect(job.error).toBeNull();
    expect(job.steps.flatMap((s) => s.serviceId ?? [])).toEqual(["mosquitto", "zigbee2mqtt"]);
    expect(kinds(job)).toEqual([
      "service done",
      "service done",
      "settings done",
      "link done",
      "link done",
      "start done",
    ]);
    expect(manager.list().every((i) => i.state === "running")).toBe(true);
    expect(value("zigbee2mqtt", "mqtt_url")).toBe("mqtt://sowel-mosquitto:1883");
    expect(value("zigbee2mqtt", "base_topic")).toBe("zigbee2mqtt");
    expect(value("zigbee2mqtt", "battery_refresh_hours")).toBe("12");
    expect(wiring.sources("zigbee2mqtt").every((s) => s.instances.length === 1)).toBe(true);
    expect(integration!.start).toHaveBeenCalled();
    expect(runner.current()).toBeNull();
    expect(JSON.stringify(jobs())).not.toContain(
      manager.revealSecrets(instance("mosquitto").id).sowel,
    );
  });

  it("gives a service's API token to who asked for the setup, not the first admin", async () => {
    const users = new UserManager(db, logger);
    const auth = new AuthService(
      db,
      users,
      new MfaService(db, users, logger),
      { secret: "s", accessTtl: 60, refreshTtl: 60 },
      logger,
    );
    const add = async (username: string) =>
      (
        await users.createUser({
          username,
          displayName: username,
          password: "password-1234",
          role: "admin",
        })
      ).id;
    await add("first");
    const asking = await add("second");
    const { manifest } = entries.find((e) => e.id === "mosquitto")!;
    manifest.sowelApi = true;
    manifest.env = { TOKEN: "{{sowel.token}}" };
    Object.assign(manager["deps"], { tokens: auth });

    await runner.start(
      "zigbee2mqtt",
      { sources: { "mqtt-broker": newBroker, zigbee2mqtt: newZ2m } },
      asking,
    );
    await vi.waitFor(() => expect(jobs().at(-1)?.status).toBe("done"), { interval: 2 });
    expect(db.prepare("SELECT user_id FROM api_tokens").all()).toEqual([{ user_id: asking }]);
  });

  describe("an integration not installed yet", () => {
    beforeEach(() => {
      offered = [{ manifest: lamps, compatible: true }];
      manifests = manifests.filter((m) => m !== lamps);
    });
    const request: SetupRequest = {
      sources: { "lamp-hub": { kind: "new", serviceId: "lamphub", inputs: { zone: "hall" } } },
    };

    it("is downloaded first, then set up like the others", async () => {
      const job = await setup(lamps.id, request);
      expect(job.error).toBeNull();
      expect(kinds(job)).toEqual(["package done", "service done", "link done", "start done"]);
      expect(wiring.sources(lamps.id)[0].instances).toEqual([instance("lamphub").id]);
    });

    it("does not come back on the source of a former install", async () => {
      settings.set("integration.lamps.hub", "http://old:80");
      settings.set("integration.lamps.every", "9");
      installPackage.mockImplementationOnce(async (o) => {
        expect(value(lamps.id, "hub")).toBe("");
        manifests.push(o.manifest);
      });
      const healthy = docker.onStart;
      docker.onStart = () => {
        throw new Error("no luck");
      };
      expect((await setup(lamps.id, request)).status).toBe("failed");
      docker.onStart = healthy;
      expect(value(lamps.id, "hub")).toBe("");
      // The rest comes back as it was.
      expect(value(lamps.id, "every")).toBe("9");
    });

    it("installs nothing else when it cannot be downloaded, and can be tried again", async () => {
      installPackage.mockRejectedValueOnce(new Error("GitHub does not answer"));
      const failed = await setup(lamps.id, request);
      expect(kinds(failed)[0]).toBe("package failed");
      expect(failed.error).toEqual({
        code: "download_failed",
        message: "GitHub does not answer",
      });
      expect(manager.list()).toEqual([]);
      expect((await setup(lamps.id, request)).status).toBe("done");
    });

    it("is refused before anything starts: unknown, too recent, or a third party's not accepted", async () => {
      await expect(runner.start("nobody", {})).rejects.toMatchObject({ code: "unknown_plugin" });
      offered = [{ manifest: lamps, compatible: false }];
      await expect(runner.start(lamps.id, request)).rejects.toMatchObject({
        code: "sowel_too_old",
      });
      offered = [{ manifest: lamps, compatible: true, communityOwner: "someone" }];
      await expect(runner.start(lamps.id, request)).rejects.toMatchObject({
        code: "community_confirmation",
        details: { owner: "someone" },
      });
      expect(installPackage).not.toHaveBeenCalled();
      expect((await setup(lamps.id, { ...request, confirmed: true })).status).toBe("done");
      expect(installPackage).toHaveBeenCalledWith(offered[0], true);
    });
  });

  it("gives a form opened again what was asked, never a secret nor in an event", async () => {
    vi.spyOn(wiring, "adopt").mockRejectedValueOnce(new Error("no luck"));
    await setup("tasmota", {
      settings: { mqtt_client_id: "sowel", mqtt_password: "pw" },
      sources: { "mqtt-broker": nas({ url: "mqtt://me:s3cret@nas:1883" }) },
    });
    expect(runner.view()).toMatchObject({
      status: "failed",
      request: {
        settings: { mqtt_client_id: "sowel" },
        sources: {
          "mqtt-broker": {
            kind: "external",
            values: { url: "mqtt://nas:1883", username: "me" },
          },
        },
      },
    });
    expect(JSON.stringify(runner.view())).not.toMatch(/s3cret|"pw"/);
    expect(jobs().every((job) => !("request" in job))).toBe(true);
  });

  it("goes on after a failure without installing anything twice (AC4)", async () => {
    const request: SetupRequest = {
      sources: { zigbee2mqtt: newZ2m, "mqtt-broker": newBroker },
    };
    const healthy = docker.onStart;
    docker.onStart = (c) => {
      healthy(c);
      if (c.options.Image.includes("zigbee2mqtt")) throw new Error("no luck");
    };
    const failed = await setup("zigbee2mqtt", request);
    expect(kinds(failed).slice(0, 3)).toEqual(["service done", "service failed", "link pending"]);
    expect(failed.error).toEqual({ code: "failed", message: "no luck" });
    expect(runner.current()?.status).toBe("failed");
    expect(manager.list().map((i) => i.serviceId)).toEqual(["mosquitto"]);

    docker.onStart = healthy;
    expect((await setup("zigbee2mqtt", request)).status).toBe("done");
    expect(
      manager
        .list()
        .map((i) => i.serviceId)
        .sort(),
    ).toEqual(["mosquitto", "zigbee2mqtt"]);
  });

  it("takes a service that can have several as it is, when only a later step had failed", async () => {
    const request: SetupRequest = {
      sources: { zigbee2mqtt: newZ2m, "mqtt-broker": newBroker },
    };
    const link = vi.spyOn(wiring, "link").mockRejectedValueOnce(new Error("no luck"));
    expect((await setup("zigbee2mqtt", request)).status).toBe("failed");
    link.mockRestore();
    expect((await setup("zigbee2mqtt", request)).status).toBe("done");
    expect(manager.list()).toHaveLength(2);
  });

  it("refuses a second setup while one runs, and says which", async () => {
    await runner.start("zigbee2mqtt", {
      sources: { "mqtt-broker": newBroker, zigbee2mqtt: newZ2m },
    });
    await expect(runner.start("tasmota", {})).rejects.toMatchObject({
      status: 409,
      code: "setup_running",
      details: { integrationId: "zigbee2mqtt" },
    });
    expect(() => runner.dismiss()).toThrow(/in progress/);
    await vi.waitFor(() => expect(runner.current()).toBeNull());
  });

  it("asks about every data kept before anything starts", async () => {
    await setup("zigbee2mqtt", { sources: { zigbee2mqtt: newZ2m, "mqtt-broker": newBroker } });
    await expect(manager.uninstall(instance("zigbee2mqtt").id)).rejects.toMatchObject({
      code: "in_use",
    });
    wiring.forgetPlugin("zigbee2mqtt");
    for (const id of ["zigbee2mqtt", "mosquitto"]) {
      await (
        await manager.uninstall(instance(id).id)
      ).done;
    }
    const sources = { zigbee2mqtt: newZ2m, "mqtt-broker": newBroker };
    await expect(runner.start("zigbee2mqtt", { sources })).rejects.toMatchObject({
      code: "kept_data",
      details: {
        kept: { zigbee2mqtt: [{ containerName: "sowel-zigbee2mqtt", name: "Zigbee2MQTT" }] },
      },
    });
    expect(manager.list()).toEqual([]);

    const back = { ...newZ2m, keptData: "sowel-zigbee2mqtt" } as SourceChoice;
    const job = await setup("zigbee2mqtt", { sources: { ...sources, zigbee2mqtt: back } });
    expect(job.status).toBe("done");
    expect(instance("zigbee2mqtt").containerName).toBe("sowel-zigbee2mqtt");
  });

  it("links an integration to what is there, and opens it to the devices on the way", async () => {
    await setup("zigbee2mqtt", { sources: { zigbee2mqtt: newZ2m, "mqtt-broker": newBroker } });
    const broker = instance("mosquitto").id;
    const job = await setup("tasmota", {
      sources: {
        "mqtt-broker": { kind: "instance", instanceIds: [broker], inputs: { lan: true } },
      },
    });
    expect(kinds(job)).toEqual(["open done", "link done", "start done"]);
    expect(manager.get(broker).inputs.lan).toBe(true);
    expect(manager.get(broker).plugins.sort()).toEqual(["tasmota", "zigbee2mqtt"]);
    expect(value("tasmota", "mqtt_url")).toBe("mqtt://sowel-mosquitto:1883");
  });

  it("goes from a broker elsewhere to Mosquitto and back, with another integration (AC6)", async () => {
    await setup("tasmota", { sources: { "mqtt-broker": nas() } });
    await setup("shelly_mqtt", { sources: { "mqtt-broker": nas() } });
    const [external] = wiring.externals();
    expect(external).toMatchObject({
      capability: "mqtt-broker",
      values: { url: "mqtt://nas:1883", username: "me" },
      integrations: ["tasmota", "shelly_mqtt"],
    });

    await setup("tasmota", {
      sources: { "mqtt-broker": newBroker },
      alsoFor: { "mqtt-broker": ["shelly_mqtt"] },
    });
    expect(wiring.externals()).toEqual([]);
    expect(manager.list()[0].plugins.sort()).toEqual(["shelly_mqtt", "tasmota"]);

    await setup("tasmota", { sources: { "mqtt-broker": nas() } });
    expect(value("tasmota", "mqtt_url")).toBe("mqtt://nas:1883");
    expect(value("tasmota", "mqtt_password")).toBe("pw");
    expect(value("shelly_mqtt", "mqtt_url")).toBe("mqtt://sowel-mosquitto:1883");
  });

  it("moves the Zigbee2MQTT of Zigbee with its broker (AC7)", async () => {
    await setup("zigbee2mqtt", { sources: { zigbee2mqtt: newZ2m, "mqtt-broker": newBroker } });
    const job = await setup("zigbee2mqtt", { sources: { "mqtt-broker": nas() } });
    expect(kinds(job)).toEqual(["move done", "link done", "start done"]);
    expect(docker.containers.get("sowel-zigbee2mqtt")!.options.Env).toContain(
      "ZIGBEE2MQTT_CONFIG_MQTT_SERVER=mqtt://nas:1883",
    );
    expect(value("zigbee2mqtt", "mqtt_url")).toBe("mqtt://nas:1883");
    expect(value("zigbee2mqtt", "base_topic")).toBe("zigbee2mqtt");
    expect(wiring.externals()).toMatchObject([
      { integrations: ["zigbee2mqtt"], instances: [instance("zigbee2mqtt").id] },
    ]);
  });

  it("changes a service elsewhere for all its users, and keeps the password left empty", async () => {
    await setup("zigbee2mqtt", { sources: { zigbee2mqtt: newZ2m, "mqtt-broker": nas() } });
    await setup("tasmota", { sources: { "mqtt-broker": nas() } });
    const [{ key }] = wiring.externals();
    await runner.changeExternal(key, { url: "mqtt://nas2:1883", password: "" });
    await vi.waitFor(() => expect(runner.current()).toBeNull());
    for (const id of ["zigbee2mqtt", "tasmota"]) {
      expect(value(id, "mqtt_url")).toBe("mqtt://nas2:1883");
      expect(value(id, "mqtt_password")).toBe("pw");
    }
    expect(docker.containers.get("sowel-zigbee2mqtt")!.options.Env).toContain(
      "ZIGBEE2MQTT_CONFIG_MQTT_SERVER=mqtt://nas2:1883",
    );
    expect(wiring.externals()).toHaveLength(1);
  });

  it("gives an external service by its key, without its password coming back", async () => {
    await setup("tasmota", { sources: { "mqtt-broker": nas() } });
    const [{ key }] = wiring.externals();
    await setup("shelly_mqtt", { sources: { "mqtt-broker": { kind: "external", key } } });
    expect(value("shelly_mqtt", "mqtt_password")).toBe("pw");
  });

  it("adds a second dongle beside the first", async () => {
    await setup("zigbee2mqtt", { sources: { zigbee2mqtt: newZ2m, "mqtt-broker": newBroker } });
    const broker = instance("mosquitto").id;
    await setup("zigbee2mqtt", {
      sources: {
        "mqtt-broker": { kind: "instance", instanceIds: [broker] },
        zigbee2mqtt: {
          kind: "new",
          serviceId: "zigbee2mqtt",
          inputs: { coordinator: "tcp://10.0.0.9:6638", adapter: "ember", base_topic: "garage" },
        },
      },
    });
    expect(value("zigbee2mqtt", "base_topic")).toBe("zigbee2mqtt, garage");
    expect(manager.list().map((i) => i.name)).toContain("Zigbee2MQTT 2");
  });

  it("does the same for a service and an integration that do not exist (AC12)", async () => {
    const hub: SourceChoice = { kind: "new", serviceId: "lamphub", inputs: { zone: "attic" } };
    docker.failPull = true;
    expect((await setup("lamps", { sources: { "lamp-hub": hub } })).error?.message).toBe(
      "no Internet",
    );
    docker.failPull = false;
    await setup("lamps", { sources: { "lamp-hub": hub }, settings: { every: "10" } });
    expect(value("lamps", "hub")).toBe("http://sowel-lamphub:8080");
    await setup("lamps", {
      sources: { "lamp-hub": { kind: "external", values: { address: "http://attic:8080" } } },
    });
    expect(value("lamps", "hub")).toBe("http://attic:8080");
    expect(manager.list()[0].plugins).toEqual([]);
  });

  const secondZ2m = (over = {}): SourceChoice => ({
    kind: "new",
    serviceId: "zigbee2mqtt",
    inputs: { coordinator: "tcp://10.0.0.9:6638", adapter: "ember", base_topic: "garage", ...over },
  });
  const installed = (...serviceIds: string[]): SourceChoice => ({
    kind: "instance",
    instanceIds: serviceIds.map((id) => instance(id).id),
  });
  /** A setup whose services are installed, and that fails when linking. */
  const failedLink = async (id: string, request: SetupRequest) => {
    const link = vi.spyOn(wiring, "link").mockRejectedValueOnce(new Error("no luck"));
    expect((await setup(id, request)).status).toBe("failed");
    link.mockRestore();
  };
  const both = { zigbee2mqtt: newZ2m, "mqtt-broker": newBroker };

  it("keeps the first dongle when the second one is tried again", async () => {
    await setup("zigbee2mqtt", { sources: both });
    const first = instance("zigbee2mqtt").id;
    const request: SetupRequest = {
      sources: { "mqtt-broker": installed("mosquitto"), zigbee2mqtt: secondZ2m() },
    };
    await failedLink("zigbee2mqtt", request);
    const job = await setup("zigbee2mqtt", request);
    expect(job.status).toBe("done");
    expect(job.steps.map((s) => s.kind)).not.toContain("service");
    expect(value("zigbee2mqtt", "base_topic")).toBe("zigbee2mqtt, garage");
    expect(manager.get(first).plugins).toEqual(["zigbee2mqtt"]);
    expect(manager.list()).toHaveLength(3);
  });

  it("changes what was installed when the second attempt corrects it", async () => {
    await failedLink("zigbee2mqtt", { sources: both });
    const corrected = { ...newZ2m, inputs: { coordinator: DONGLE, adapter: "ember" } };
    const job = await setup("zigbee2mqtt", {
      sources: { ...both, zigbee2mqtt: corrected as SourceChoice },
    });
    expect(kinds(job)[0]).toBe("open done");
    expect(manager.list()).toHaveLength(2);
    expect(instance("zigbee2mqtt").inputs.adapter).toBe("ember");
  });

  it("does not take over a service once the failed setup is dismissed, or it is used", async () => {
    await failedLink("zigbee2mqtt", { sources: both });
    const dongle = instance("zigbee2mqtt").id;
    await wiring.linkAll("zigbee2mqtt", dongle);
    // Linked by hand since: another one is installed even without dismissing.
    const other = { sources: { "mqtt-broker": installed("mosquitto"), zigbee2mqtt: secondZ2m() } };
    expect((await setup("zigbee2mqtt", other)).status).toBe("done");
    expect(manager.list()).toHaveLength(3);
    expect(manager.get(dongle).inputs.coordinator).toBe(DONGLE);

    const third = secondZ2m({ coordinator: "tcp://10.0.0.8:6638", base_topic: "attic" });
    const next = { sources: { "mqtt-broker": installed("mosquitto"), zigbee2mqtt: third } };
    await failedLink("zigbee2mqtt", next);
    runner.dismiss();
    await expect(runner.start("zigbee2mqtt", next)).rejects.toMatchObject({ code: "input_taken" });
  });

  it("remembers a failed setup when another integration is refused or set up", async () => {
    await failedLink("zigbee2mqtt", { sources: both });
    await expect(
      runner.start("tasmota", { sources: { "mqtt-broker": { kind: "none" } } }),
    ).rejects.toMatchObject({ code: "requirement_unmet" });
    await setup("tasmota", { sources: { "mqtt-broker": installed("mosquitto") } });
    expect((await setup("zigbee2mqtt", { sources: both })).status).toBe("done");
    expect(manager.list()).toHaveLength(2);
  });

  it("refuses an address left empty, typed or changed", async () => {
    await setup("tasmota", { sources: { "mqtt-broker": nas() } });
    const [{ key }] = wiring.externals();
    await expect(runner.changeExternal(key, { url: " " })).rejects.toMatchObject({
      code: "requirement_unmet",
    });
    await expect(
      runner.start("shelly_mqtt", { sources: { "mqtt-broker": nas({ url: "" }) } }),
    ).rejects.toMatchObject({ code: "requirement_unmet" });
    expect(value("tasmota", "mqtt_url")).toBe("mqtt://nas:1883");
  });

  it("keeps the password of each user of one address", async () => {
    await setup("tasmota", { sources: { "mqtt-broker": nas({ password: "old" }) } });
    await setup("shelly_mqtt", { sources: { "mqtt-broker": nas({ password: "good" }) } });
    const [{ key }] = wiring.externals();
    await runner.changeExternal(key, { url: "mqtt://nas2:1883", password: "" });
    await vi.waitFor(() => expect(runner.current()).toBeNull());
    expect(value("tasmota", "mqtt_password")).toBe("old");
    expect(value("shelly_mqtt", "mqtt_password")).toBe("good");
    expect(value("shelly_mqtt", "mqtt_url")).toBe("mqtt://nas2:1883");
  });

  it("never shows a login typed in the address, and keeps it", async () => {
    const url = "mqtt://me:s3cret@nas:1883";
    await setup("tasmota", {
      sources: { "mqtt-broker": nas({ url, username: "", password: "" }) },
    });
    const [external] = wiring.externals();
    expect(external.values).toEqual({ url: "mqtt://nas:1883" });
    await runner.changeExternal(external.key, { url: "mqtt://nas2:1883", password: "" });
    await vi.waitFor(() => expect(runner.current()).toBeNull());
    expect(value("tasmota", "mqtt_url")).toBe("mqtt://me:s3cret@nas2:1883");
  });

  it("gives a stopped service its new input and its new source at once, once that one runs", async () => {
    await setup("zigbee2mqtt", { sources: { zigbee2mqtt: newZ2m, "mqtt-broker": nas() } });
    const z2m = instance("zigbee2mqtt").id;
    await manager.stopInstance(z2m);
    const starts = vi.spyOn(manager, "reconfigure");
    const job = await setup("zigbee2mqtt", {
      sources: {
        zigbee2mqtt: { kind: "instance", instanceIds: [z2m], inputs: { adapter: "ember" } },
        "mqtt-broker": newBroker,
      },
    });
    expect(job.error).toBeNull();
    expect(kinds(job).slice(0, 3)).toEqual(["service done", "move done", "run done"]);
    expect(job.steps.filter((s) => s.kind === "move")).toHaveLength(1);
    expect(starts).toHaveBeenCalledTimes(1);
    expect(manager.get(z2m)).toMatchObject({ state: "running", inputs: { adapter: "ember" } });
    expect(wiring.sourcesOf(z2m)["mqtt-broker"]).toEqual({
      kind: "instance",
      instanceId: instance("mosquitto").id,
    });
  });

  it("gets a stopped service running before installing one that relies on it", async () => {
    await setup("tasmota", { sources: { "mqtt-broker": newBroker } });
    const broker = instance("mosquitto").id;
    await manager.stopInstance(broker);
    const job = await setup("zigbee2mqtt", {
      sources: { zigbee2mqtt: newZ2m, "mqtt-broker": installed("mosquitto") },
    });
    expect(kinds(job).slice(0, 2)).toEqual(["run done", "service done"]);
  });

  it("refuses a name or an address that cannot be, before anything starts", async () => {
    const sources = { zigbee2mqtt: newZ2m, "mqtt-broker": newBroker };
    await expect(
      runner.start("zigbee2mqtt", {
        sources: { ...sources, zigbee2mqtt: { ...newZ2m, name: "a\u0007b" } as SourceChoice },
      }),
    ).rejects.toMatchObject({ code: "invalid_name" });
    for (const username of ["a\u0007b", "x".repeat(1025)]) {
      await expect(
        runner.start("zigbee2mqtt", { sources: { ...sources, "mqtt-broker": nas({ username }) } }),
      ).rejects.toMatchObject({ code: "invalid_requirement" });
    }
    expect(manager.list()).toEqual([]);
    expect(runner.current()).toBeNull();
  });

  it("starts a chosen service that is stopped, and makes again one that is gone", async () => {
    await setup("tasmota", { sources: { "mqtt-broker": newBroker } });
    const { id } = instance("mosquitto");
    await manager.stopInstance(id);
    const again = { sources: { "mqtt-broker": installed("mosquitto") } };
    expect(kinds(await setup("shelly_mqtt", again))[0]).toBe("run done");
    expect(manager.get(id).state).toBe("running");

    docker.containers.delete("sowel-mosquitto");
    db.prepare(
      "UPDATE managed_service_instances SET state='error', state_reason='interrupted' WHERE id=?",
    ).run(id);
    expect(kinds(await setup("shelly_mqtt", again))[0]).toBe("run done");
    expect(manager.get(id).state).toBe("running");
    expect(docker.containers.has("sowel-mosquitto")).toBe(true);
  });

  it("tells every integration that moves with a service they share", async () => {
    const twin = structuredClone(registry.find((e) => e.id === "zigbee2mqtt")!);
    twin.id = "twin";
    manifests.push(twin);
    await setup("zigbee2mqtt", { sources: both });
    await setup("twin", {
      sources: { zigbee2mqtt: installed("zigbee2mqtt"), "mqtt-broker": installed("mosquitto") },
    });
    const job = await setup("zigbee2mqtt", { sources: { "mqtt-broker": nas() } });
    expect(job.steps.map((s) => `${s.kind} ${s.integrationId ?? ""}`)).toEqual([
      "move ",
      "link zigbee2mqtt",
      "link twin",
      "start zigbee2mqtt",
    ]);
    expect(value("twin", "mqtt_url")).toBe("mqtt://nas:1883");
  });

  it("empties the settings of a service done without", async () => {
    manifests.push({
      ...lamps,
      id: "maybe",
      requires: [{ ...lamps.requires![0], optional: true }],
    });
    await setup("maybe", {
      sources: { "lamp-hub": { kind: "new", serviceId: "lamphub", inputs: { zone: "attic" } } },
    });
    expect(value("maybe", "hub")).toBe("http://sowel-lamphub:8080");
    await setup("maybe", { sources: { "lamp-hub": { kind: "none" } } });
    expect(value("maybe", "hub")).toBe("");
    expect(manager.list()[0].plugins).toEqual([]);
  });

  it("refuses what a service there would not take, before anything starts", async () => {
    await setup("tasmota", { sources: { "mqtt-broker": newBroker } });
    const before = manager.list();
    const broker = { ...installed("mosquitto"), inputs: { nope: true } } as SourceChoice;
    await expect(
      runner.start("zigbee2mqtt", { sources: { "mqtt-broker": broker, zigbee2mqtt: newZ2m } }),
    ).rejects.toMatchObject({ status: 400 });
    expect(manager.list()).toEqual(before);
  });

  it("numbers a long name without going past what is allowed", async () => {
    await setup("zigbee2mqtt", {
      sources: { ...both, zigbee2mqtt: { ...newZ2m, name: "z".repeat(60) } as SourceChoice },
    });
    const second = { ...secondZ2m(), name: "z".repeat(60) } as SourceChoice;
    const job = await setup("zigbee2mqtt", {
      sources: { "mqtt-broker": installed("mosquitto"), zigbee2mqtt: second },
    });
    expect(job.status).toBe("done");
    expect(manager.list().map((i) => i.name)).toContain(`${"z".repeat(58)} 2`);
  });

  it("refuses what is not right before anything starts", async () => {
    const refused = async (id: string, request: SetupRequest, code: string) => {
      await expect(runner.start(id, request)).rejects.toMatchObject({ code });
      expect(manager.list()).toEqual([]);
      expect(runner.current()).toBeNull();
    };
    await refused("nobody", {}, "unknown_plugin");
    await refused("lamps", { settings: { every: "2" } }, "invalid_setting");
    await refused("lamps", { settings: { nope: "2" } }, "unknown_setting");
    await refused("zigbee2mqtt", { sources: { zigbee2mqtt: newZ2m } }, "requirement_unmet");
    await refused("tasmota", { sources: { "mqtt-broker": { kind: "none" } } }, "requirement_unmet");
    await refused("tasmota", { sources: { "lamp-hub": newBroker } }, "invalid_requirement");
    await refused("tasmota", { sources: { "mqtt-broker": newZ2m } }, "service_cycle");
    await refused(
      "tasmota",
      { sources: { "mqtt-broker": nas({ url: "", username: "", password: "" }) } },
      "requirement_unmet",
    );
    await refused(
      "tasmota",
      { sources: { "mqtt-broker": newBroker }, alsoFor: { "mqtt-broker": ["lamps"] } },
      "invalid_requirement",
    );
  });

  it("stops when the integration is removed meanwhile, and leaves the services", async () => {
    const pull = docker.pull;
    docker.pull = async (ref, progress) => {
      manifests = manifests.filter((m) => m.id !== "tasmota");
      return pull(ref, progress);
    };
    const job = await setup("tasmota", { sources: { "mqtt-broker": newBroker } });
    expect(job.error?.code).toBe("integration_removed");
    expect(manager.list()).toHaveLength(1);
    runner.dismiss();
    expect(runner.current()).toBeNull();
  });

  it("does not take the address of a removed service for one elsewhere", async () => {
    await setup("tasmota", { sources: { "mqtt-broker": newBroker } });
    wiring.forgetPlugin("tasmota");
    await (
      await manager.uninstall(instance("mosquitto").id, { deleteData: true })
    ).done;
    docker.pulled = [];
    docker.pull = async () => {
      throw new Error("no Internet");
    };
    const job = await setup("tasmota", { sources: { "mqtt-broker": newBroker } });
    expect(job.status).toBe("failed");
    expect(wiring.externals()).toEqual([]);
    expect(wiring.sources("tasmota")[0]).toMatchObject({ instances: [], external: null });
  });

  it("leaves the network of a Zigbee2MQTT elsewhere for the one it installs", async () => {
    settings.setMany({
      "integration.zigbee2mqtt.mqtt_url": "mqtt://nas:1883",
      "integration.zigbee2mqtt.base_topic": "maison",
    });
    await setup("zigbee2mqtt", { sources: both });
    expect(value("zigbee2mqtt", "base_topic")).toBe("zigbee2mqtt");
  });

  it("gives a stopped service its new dongle before starting it", async () => {
    await setup("zigbee2mqtt", { sources: both });
    const { id } = instance("zigbee2mqtt");
    db.prepare(
      "UPDATE managed_service_instances SET state='needs_attention', state_reason='device_missing' WHERE id=?",
    ).run(id);
    const recreate = vi.spyOn(manager, "recreate").mockRejectedValue(new Error("no such dongle"));
    const job = await setup("zigbee2mqtt", {
      sources: {
        zigbee2mqtt: { kind: "instance", instanceIds: [id], inputs: { adapter: "ember" } },
      },
    });
    expect(kinds(job).slice(0, 2)).toEqual(["open done", "run done"]);
    expect(recreate).not.toHaveBeenCalled();
    expect(manager.get(id).state).toBe("running");
  });

  it("goes on when an integration that moves along is removed meanwhile", async () => {
    await setup("tasmota", { sources: { "mqtt-broker": nas() } });
    await setup("shelly_mqtt", { sources: { "mqtt-broker": nas() } });
    const pull = docker.pull;
    docker.pull = async (ref, progress) => {
      manifests = manifests.filter((m) => m.id !== "shelly_mqtt");
      return pull(ref, progress);
    };
    const job = await setup("tasmota", {
      sources: { "mqtt-broker": newBroker },
      alsoFor: { "mqtt-broker": ["shelly_mqtt"] },
    });
    expect(job.status).toBe("done");
    expect(value("tasmota", "mqtt_url")).toContain("sowel-mosquitto");
  });

  it("does not fail the setup of an integration that does not start", async () => {
    integration!.start = async () => {
      throw new Error("wrong password");
    };
    expect((await setup("lamps", { settings: { hub: "http://x" } })).status).toBe("done");
  });

  it("says that an integration did not load, unless it is paused", async () => {
    integration = null;
    const job = await setup("lamps", { settings: { hub: "http://x" } });
    expect(job).toMatchObject({ status: "failed", error: { code: "integration_not_loaded" } });
    // Its download had failed when Sowel started: a second try brings it back.
    const back = { isConfigured: () => true, start: vi.fn(), stop: vi.fn() };
    load.mockImplementationOnce(async () => {
      integration = back;
    });
    expect((await setup("lamps", { settings: { hub: "http://x" } })).status).toBe("done");
    integration = null;
    paused = true;
    expect((await setup("lamps", { settings: { hub: "http://x" } })).status).toBe("done");
  });
});
