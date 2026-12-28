import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type Database from "better-sqlite3";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DONGLE, FakeDocker } from "../test-helpers/fake-docker.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import type { EngineEvent, ServiceCatalogEntry } from "../shared/types.js";
import { DockerHost as RealDockerHost, type DockerHost } from "./docker-host.js";
import { OperationLock } from "./operation-lock.js";
import type { ServiceCatalog } from "./service-catalog.js";
import { LogRingBuffer } from "../core/log-buffer.js";
import { ServiceManager, type ServiceManagerDeps } from "./service-manager.js";
import { buildManualInstall, SOWEL_TOKEN_TO_FILL } from "./manual-install.js";
import { AuthService } from "../auth/auth-service.js";
import { MfaService } from "../auth/mfa-service.js";
import { UserManager } from "../auth/user-manager.js";
import { deriveState } from "./service-state.js";

const logger = createLogger("silent").logger;
const shipped = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../services/registry.json"), "utf-8"),
) as ServiceCatalogEntry[];

describe("ServiceManager", () => {
  let db: Database.Database;
  let docker: FakeDocker;
  let bus: EventBus;
  let events: EngineEvent[];
  let manager: ServiceManager;
  let entries: ServiceCatalogEntry[];
  let snapshotDir: string;

  const make = (over: Partial<ServiceManagerDeps> = {}) =>
    new ServiceManager({
      db,
      docker: docker as unknown as DockerHost,
      catalog: {
        list: () => entries,
        get: (id: string) => entries.find((e) => e.id === id) ?? null,
        isCompatible: (e: ServiceCatalogEntry) => e.sowelVersion !== ">=99.0.0",
      } as unknown as ServiceCatalog,
      eventBus: bus,
      logger,
      sowelId: "me",
      shadowMode: false,
      snapshotDir: join(snapshotDir, "snapshots"),
      restoreDir: join(snapshotDir, "restore"),
      healthPollMs: 1,
      ...over,
    });

  beforeEach(() => {
    db = createMigratedTestDb();
    docker = new FakeDocker();
    snapshotDir = mkdtempSync(join(tmpdir(), "sowel-services-"));
    bus = new EventBus(logger);
    events = [];
    bus.on((e) => events.push(e));
    entries = structuredClone(shipped);
    manager = make();
  });
  afterEach(() => {
    manager.stop();
    vi.useRealTimers();
    db.close();
    rmSync(snapshotDir, { recursive: true, force: true });
  });

  const installBroker = async (inputs = {}) => {
    const op = await manager.install({ serviceId: "mosquitto", name: "Mosquitto", inputs });
    await op.done;
    return op.instance.id;
  };
  const z2m = (brokerId: string, over: Record<string, unknown> = {}) => ({
    serviceId: "zigbee2mqtt",
    name: "Maison",
    inputs: { coordinator: DONGLE, adapter: "zstack" },
    requires: { "mqtt-broker": { kind: "instance" as const, instanceId: brokerId } },
    ...over,
  });
  const steps = () =>
    events.flatMap((e) =>
      e.type === "service.operation.progress" && e.percent === undefined
        ? [`${e.step} ${e.status}`]
        : [],
    );
  const envOf = (name: string): string[] => docker.containers.get(name)!.options.Env;

  it("installs step by step, and ends running", async () => {
    const op = await manager.install({ serviceId: "mosquitto", name: "Mosquitto" });
    expect(op.instance).toMatchObject({ state: "installing", busy: true });
    expect(JSON.stringify(op.instance)).not.toContain("secret");
    await op.done;
    expect(steps()).toEqual(
      ["check", "pull", "prepare", "create", "start", "health"].flatMap((s) => [
        `${s} running`,
        `${s} done`,
      ]),
    );
    expect(manager.get(op.instance.id)).toMatchObject({
      state: "running",
      busy: false,
      containerName: "sowel-mosquitto",
    });
    const container = docker.containers.get("sowel-mosquitto")!;
    expect(container.options.HostConfig.NetworkMode).toBe("sowel_default");
    expect(container.files.get("/mosquitto/config/passwd")).toMatch(/^sowel:\$7\$/);
    expect(docker.lock.holder).toBeNull();
  });

  it("gives Zigbee2MQTT the address and password of the broker it is linked to", async () => {
    const broker = await installBroker();
    const op = await manager.install(z2m(broker));
    await op.done;
    const password = manager.revealSecrets(broker).sowel;
    expect(envOf("sowel-zigbee2mqtt")).toContain(
      "ZIGBEE2MQTT_CONFIG_MQTT_SERVER=mqtt://sowel-mosquitto:1883",
    );
    expect(envOf("sowel-zigbee2mqtt")).toContain(`ZIGBEE2MQTT_CONFIG_MQTT_PASSWORD=${password}`);
    expect(manager.get(broker).usedBy).toEqual([op.instance.id]);
  });

  it("installs without starting, and leaves it stopped through a restart of Sowel", async () => {
    const op = await manager.install(z2m(await installBroker(), { start: false }));
    await op.done;
    expect(manager.get(op.instance.id).state).toBe("stopped");
    expect(docker.calls).not.toContain("start sowel-zigbee2mqtt");
    manager.stop();
    manager = make();
    await manager.start();
    expect(manager.get(op.instance.id).state).toBe("stopped");
    expect(docker.calls).not.toContain("start sowel-zigbee2mqtt");
    expect((await manager.startInstance(op.instance.id)).state).toBe("running");
  });

  it("installs stopped beside the broker it will replace, still on the port", async () => {
    const old = createServer().listen(0, "127.0.0.1");
    await new Promise((done) => old.once("listening", done));
    try {
      docker.self_!.gateway = "127.0.0.1";
      const publish = entries.find((e) => e.id === "mosquitto")!.manifest.ports[0].publish!;
      publish.hostPort = (old.address() as AddressInfo).port;
      const request = { serviceId: "mosquitto", name: "Mosquitto", inputs: { lan: true } };

      await (
        await manager.install(request)
      ).done;
      expect(manager.list()).toEqual([]);

      const op = await manager.install({ ...request, start: false });
      await op.done;
      expect(manager.get(op.instance.id).state).toBe("stopped");
    } finally {
      old.close();
    }
  });

  it("opens the port again after a start refused because it was taken", async () => {
    const op = await manager.install({
      serviceId: "mosquitto",
      name: "Mosquitto",
      inputs: { lan: true },
      start: false,
    });
    await op.done;
    const id = op.instance.id;
    const first = docker.containers.get("sowel-mosquitto")!.id;

    docker.portsTaken = true;
    await expect(manager.startInstance(id)).rejects.toMatchObject({
      code: "port_taken",
      details: { port: 1883 },
    });
    docker.portsTaken = false;

    // Cut while the container is made again, it would lack its files.
    const createContainer = docker.createContainer;
    let during = "";
    docker.createContainer = async (options) => {
      during = manager.get(id).state;
      return createContainer(options);
    };
    expect((await manager.startInstance(id)).state).toBe("running");
    expect(during).toBe("updating");
    const inspect = await docker.inspect("sowel-mosquitto");
    expect(inspect!.Id).not.toBe(first);
    expect(inspect!.NetworkSettings.Ports["1883/tcp"]).toHaveLength(1);
    expect(docker.volumes.has("sowel-mosquitto-data")).toBe(true);
  });

  describe("an install that fails leaves nothing", () => {
    const nothingLeft = () => {
      expect(manager.list()).toEqual([]);
      expect(docker.containers.size).toBe(0);
      expect(docker.volumes.size).toBe(0);
      expect(docker.lock.holder).toBeNull();
    };

    it("at the pull", async () => {
      docker.failPull = true;
      const op = await manager.install({ serviceId: "mosquitto", name: "Mosquitto" });
      expect(await op.failure).toEqual({ code: "download_failed", message: "no Internet" });
      expect(steps().at(-1)).toBe("pull failed");
      nothingLeft();
    });

    it("when it never gets healthy, with the end of its log", async () => {
      docker.onStart = (c) => {
        c.status = "restarting";
        c.restarts = 3;
      };
      await installBroker();
      const failure = events.find(
        (e) => e.type === "service.operation.progress" && e.status === "failed",
      );
      expect(failure).toMatchObject({ step: "health" });
      expect((failure as any).message).toContain("last words");
      nothingLeft();
    });

    it("but keeps the data of a previous install", async () => {
      const id = await installBroker();
      await (
        await manager.uninstall(id)
      ).done;
      expect([...docker.volumes.keys()]).toEqual(["sowel-mosquitto-data"]);
      docker.failPull = false;
      docker.onStart = () => {
        throw new Error("refused");
      };
      await installBroker();
      expect([...docker.volumes.keys()]).toEqual(["sowel-mosquitto-data"]);
    });

    it("when the dongle is not plugged in, before anything is pulled", async () => {
      const broker = await installBroker();
      docker.pulled = [];
      docker.plugged = [];
      await (
        await manager.install(z2m(broker))
      ).done;
      expect(steps().at(-1)).toBe("check failed");
      expect(docker.pulled).toEqual([]);
      expect(manager.list()).toHaveLength(1);
    });
  });

  describe("refuses", () => {
    it.each([
      ["an unknown service", { serviceId: "nope", name: "x" }, "unknown_service"],
      ["an empty name", { serviceId: "mosquitto", name: "  " }, "invalid_name"],
      ["a requirement left out", { ...z2m("x"), requires: {} }, "requirement_unmet"],
      ["a provider that does not exist", z2m("x"), "invalid_requirement"],
      [
        "an external broker without an address",
        { ...z2m("x"), requires: { "mqtt-broker": { kind: "external" as const, values: {} } } },
        "invalid_requirement",
      ],
    ])("%s", async (_, request, code) => {
      await expect(manager.install(request as any)).rejects.toMatchObject({ code });
      expect(manager.list()).toEqual([]);
    });

    it("a second Mosquitto, a name, a dongle or a topic already used", async () => {
      const broker = await installBroker();
      await expect(
        manager.install({ serviceId: "mosquitto", name: "Other" }),
      ).rejects.toMatchObject({ code: "already_installed" });
      await (
        await manager.install(z2m(broker))
      ).done;
      await expect(manager.install(z2m(broker))).rejects.toMatchObject({ code: "name_taken" });
      await expect(manager.install(z2m(broker, { name: "B" }))).rejects.toMatchObject({
        code: "input_taken",
      });
      const inputs = { coordinator: "tcp://10.0.0.5:6638", adapter: "zstack" };
      await expect(manager.install(z2m(broker, { name: "B", inputs }))).rejects.toThrow(
        /base_topic/,
      );
      const second = await manager.install(
        z2m(broker, { name: "B", inputs: { ...inputs, base_topic: "z2" } }),
      );
      await second.done;
      expect(second.instance.containerName).toBe("sowel-zigbee2mqtt-2");
    });

    it("a service that needs a newer Sowel", async () => {
      entries[0].sowelVersion = ">=99.0.0";
      await expect(manager.install({ serviceId: "mosquitto", name: "M" })).rejects.toMatchObject({
        code: "sowel_too_old",
      });
    });

    it("to start while another Docker operation runs", async () => {
      const release = docker.lock.acquire("Sowel update");
      await expect(manager.install({ serviceId: "mosquitto", name: "M" })).rejects.toThrow(
        /Sowel update/,
      );
      expect(manager.list()).toEqual([]);
      release();
    });
  });

  describe("what is not Sowel's is never touched", () => {
    const foreign = (labels = {}) =>
      docker.containers.set("sowel-mosquitto", {
        id: "foreign",
        options: { Labels: labels, HostConfig: {} },
        files: new Map(),
        status: "running",
        error: "",
        health: "",
        restarts: 0,
      });

    it("a container that has the name", async () => {
      foreign();
      await expect(manager.install({ serviceId: "mosquitto", name: "M" })).rejects.toMatchObject({
        code: "container_name_taken",
      });
      expect(docker.containers.get("sowel-mosquitto")!.id).toBe("foreign");
    });

    it("a volume that has the name", async () => {
      docker.volumes.set("sowel-mosquitto-data", {});
      await installBroker();
      expect(steps().at(-1)).toBe("prepare failed");
      expect(docker.volumes.has("sowel-mosquitto-data")).toBe(true);
    });

    it.each([
      ["with no label", {}],
      [
        "with the labels of another Sowel",
        { "org.sowel.managed": "true", "org.sowel.id": "other", "org.sowel.instance": "ID" },
      ],
    ])("a container %s that took the place of an instance", async (_, labels) => {
      const id = await installBroker();
      docker.containers.clear();
      foreign(JSON.parse(JSON.stringify(labels).replace("ID", id)));
      docker.calls = [];
      for (const action of ["startInstance", "stopInstance", "restartInstance"] as const) {
        await expect(manager[action](id)).rejects.toMatchObject({ code: "foreign_container" });
      }
      await expect(manager.logs(id, 10)).rejects.toMatchObject({ code: "container_missing" });
      await (
        await manager.recreate(id)
      ).done;
      await (
        await manager.uninstall(id, { deleteData: true })
      ).done;
      expect(docker.calls).toEqual([]);
      expect(docker.containers.get("sowel-mosquitto")!.id).toBe("foreign");
    });
  });

  describe("when Sowel stops (#1652)", () => {
    /** A recreate held at its start, until `finish` is called. */
    const recreateHeld = async () => {
      const id = await installBroker();
      let finish!: () => void;
      const held = new Promise<void>((resolve) => (finish = resolve));
      const { createContainer } = docker;
      docker.createContainer = async (options) => {
        await held;
        return createContainer(options);
      };
      const { done } = await manager.recreate(id);
      return { id, done, finish };
    };

    it("waits for the running operation to its last write", async () => {
      const { id, finish } = await recreateHeld();
      manager.stop();
      let over = false;
      const settled = manager.settled(5000).then((result) => {
        over = true;
        return result;
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(over).toBe(false);

      finish();
      expect(await settled).toBe(true);
      expect(manager.get(id)).toMatchObject({ state: "running", busy: false });
      expect(docker.lock.holder).toBeNull();
    });

    it("gives up on one that takes too long, found interrupted at the next start", async () => {
      const { id, done, finish } = await recreateHeld();
      manager.stop();
      expect(await manager.settled(10)).toBe(false);
      expect(manager.get(id).state).toBe("updating");

      const next = make();
      await next.start();
      expect(next.get(id)).toMatchObject({ state: "error", stateReason: "interrupted" });
      next.stop();
      finish();
      await done;
    });

    it("a cut operation that ends on a closed database is not an unhandled rejection", async () => {
      const { done, finish } = await recreateHeld();
      manager.stop();
      expect(await manager.settled(10)).toBe(false);
      db.close();
      finish();
      await expect(done).resolves.toBeUndefined();
    });

    it("starts nothing new, and has nothing to wait for", async () => {
      const id = await installBroker();
      manager.stop();
      await expect(manager.recreate(id)).rejects.toMatchObject({ code: "stopping" });
      await expect(manager.restartInstance(id)).rejects.toMatchObject({ code: "stopping" });
      expect(await manager.settled(5000)).toBe(true);
      expect(manager.get(id)).toMatchObject({ state: "running", busy: false });
    });
  });

  describe("shadow mode", () => {
    it("changes nothing, and still lists the instances", async () => {
      const id = await installBroker();
      const shadow = make({ shadowMode: true });
      docker.calls = [];
      const pulled = docker.pulled.length;
      await shadow.start();
      expect(shadow.list()).toHaveLength(1);
      expect(await shadow.availability()).toMatchObject({ available: false, reason: "shadow" });
      const code = "unavailable_shadow";
      await expect(shadow.install({ serviceId: "mosquitto", name: "x" })).rejects.toMatchObject({
        code,
      });
      await expect(shadow.stopInstance(id)).rejects.toMatchObject({ code });
      await expect(shadow.recreate(id)).rejects.toMatchObject({ code });
      await expect(shadow.reconfigure(id, {})).rejects.toMatchObject({ code });
      await expect(shadow.uninstall(id)).rejects.toMatchObject({ code });
      expect(docker.calls).toEqual([]);
      expect(docker.pulled).toHaveLength(pulled);
    });
  });

  describe("reconfigure", () => {
    it("replaces the container, keeps the data and the password", async () => {
      const id = await installBroker();
      const before = manager.revealSecrets(id);
      await (
        await manager.reconfigure(id, { name: "Broker", inputs: { lan: true } })
      ).done;
      expect(manager.get(id)).toMatchObject({ name: "Broker", state: "running" });
      expect(manager.revealSecrets(id)).toEqual(before);
      const options = docker.containers.get("sowel-mosquitto")!.options;
      expect(options.HostConfig.PortBindings).toEqual({ "1883/tcp": [{ HostPort: "1883" }] });
      expect(docker.volumes.size).toBe(1);
    });

    it("comes back to the previous settings when the new ones do not start", async () => {
      const broker = await installBroker();
      const op = await manager.install(z2m(broker));
      await op.done;
      const works = docker.onStart;
      docker.onStart = (c) => {
        if (c.options.Env.includes("ZIGBEE2MQTT_CONFIG_SERIAL_ADAPTER=ember")) {
          c.status = "restarting";
          c.restarts = 5;
        } else works(c);
      };
      await (
        await manager.reconfigure(op.instance.id, { inputs: { adapter: "ember" } })
      ).done;
      expect(steps()).toContain("health failed");
      expect(manager.get(op.instance.id)).toMatchObject({ state: "running" });
      expect(manager.get(op.instance.id).inputs.adapter).toBe("zstack");
      expect(envOf("sowel-zigbee2mqtt")).toContain("ZIGBEE2MQTT_CONFIG_SERIAL_ADAPTER=zstack");
      // Told to a page opened afterwards, until something else is done to it.
      expect(manager.get(op.instance.id).undone).toMatchObject({ code: "not_healthy" });
      docker.onStart = works;
      await (
        await manager.reconfigure(op.instance.id, { inputs: { adapter: "ember" } })
      ).done;
      expect(manager.get(op.instance.id).undone).toBeNull();
    });

    it("says nothing was undone when a container could not be made again, or after a restart", async () => {
      const id = await installBroker();
      const works = docker.onStart;
      docker.onStart = () => {
        throw new Error("no luck");
      };
      expect(await (await manager.recreate(id)).failure).not.toBeNull();
      docker.onStart = works;
      await manager.startInstance(id);
      expect(manager.get(id)).toMatchObject({ state: "running", undone: null });

      docker.onStart = (c) => {
        docker.onStart = works;
        works(c);
        throw new Error("no luck");
      };
      await (
        await manager.reconfigure(id, { inputs: { lan: true } })
      ).done;
      expect(manager.get(id).undone).not.toBeNull();
      await manager.restartInstance(id);
      expect(manager.get(id).undone).toBeNull();
    });

    it("refuses to rely on a service that is being uninstalled", async () => {
      const id = await installBroker();
      let removed = () => {};
      vi.spyOn(docker, "remove").mockReturnValueOnce(new Promise((done) => (removed = done)));
      const leaving = await manager.uninstall(id);
      await expect(manager.install(z2m(id))).rejects.toMatchObject({ status: 409, code: "busy" });
      expect(() => manager.requireStaying(id)).toThrow(/being uninstalled/);
      removed();
      await leaving.done;
      expect(() => manager.requireStaying(id)).not.toThrow();
    });

    it("leaves a stopped instance stopped", async () => {
      const id = await installBroker();
      await manager.stopInstance(id);
      await (
        await manager.reconfigure(id, { inputs: { lan: true } })
      ).done;
      expect(manager.get(id).state).toBe("stopped");
    });

    it("moves to an external broker, and frees the managed one", async () => {
      const broker = await installBroker();
      const op = await manager.install(z2m(broker));
      await op.done;
      const values = { url: "mqtt://10.0.0.9:1883" };
      await (
        await manager.reconfigure(op.instance.id, {
          requires: { "mqtt-broker": { kind: "external", values } },
        })
      ).done;
      expect(envOf("sowel-zigbee2mqtt")).toContain(
        "ZIGBEE2MQTT_CONFIG_MQTT_SERVER=mqtt://10.0.0.9:1883",
      );
      expect(envOf("sowel-zigbee2mqtt").some((e) => e.includes("MQTT_USER"))).toBe(false);
      expect(manager.get(broker).usedBy).toEqual([]);
    });
  });

  describe("update", () => {
    const NAME = "sowel-zigbee2mqtt";
    let id: string;
    let first: ServiceCatalogEntry;
    beforeEach(async () => {
      const op = await manager.install(z2m(await installBroker()));
      await op.done;
      id = op.instance.id;
      docker.content.set(NAME, { "database.db": "v1", "log/today": "x" });
      first = structuredClone(entries.find((e) => e.id === "zigbee2mqtt")!);
      docker.calls = [];
      events = [];
    });
    const release = (version: string, digit: string, change?: (e: ServiceCatalogEntry) => void) => {
      const entry = entries.find((e) => e.id === "zigbee2mqtt")!;
      entry.version = version;
      entry.digest = `sha256:${digit.repeat(64)}`;
      change?.(entry);
    };
    const run = async () => (await manager.update(id)).done;
    const image = () => docker.containers.get(NAME)!.options.Image as string;

    it("is offered only for a newer version this Sowel can run", async () => {
      expect(manager.get(id).updateVersion).toBeNull();
      await expect(manager.update(id)).rejects.toMatchObject({ code: "up_to_date" });
      release("1.1.0", "b");
      expect(manager.get(id).updateVersion).toBe("1.1.0");
      expect(manager.get(id).pendingUpdate).toBeNull();
      release("1.2.0", "b", (e) => (e.sowelVersion = ">=99.0.0"));
      expect(manager.get(id).updateVersion).toBeNull();
      await expect(manager.update(id)).rejects.toMatchObject({ code: "up_to_date" });
    });

    it("pulls before it stops anything, copies the data, keeps the secrets", async () => {
      release("1.1.0", "b");
      await run();
      expect(steps().filter((s) => s.endsWith("done"))).toEqual(
        ["check", "pull", "backup", "create", "start", "health"].map((s) => `${s} done`),
      );
      expect(image()).toContain("b".repeat(64));
      expect(manager.get(id)).toMatchObject({ version: "1.1.0", state: "running" });
      expect(existsSync(join(snapshotDir, "snapshots", id, "0.tar"))).toBe(true);
      expect(docker.volumes.size).toBe(2);
      expect(docker.removedImages).toEqual([]);
    });

    it("frees the image of two versions ago, not the previous one", async () => {
      release("1.1.0", "b");
      await run();
      release("1.2.0", "c");
      await run();
      expect(docker.removedImages).toEqual([`${first.image}@${first.digest}`]);
    });

    it("goes back to the previous version and its data when the new one fails", async () => {
      release("1.1.0", "b");
      const works = docker.onStart;
      docker.onStart = (c) => {
        if (!c.options.Image.includes("b".repeat(64))) return works(c);
        docker.content.set(NAME, { "database.db": "migrated", "database.db-wal": "new" });
        c.status = "restarting";
        c.restarts = 5;
      };
      await run();
      expect(steps()).toContain("health failed");
      expect(image()).toContain(first.digest);
      expect(docker.content.get(NAME)).toEqual({ "database.db": "v1" });
      expect(manager.get(id)).toMatchObject({ version: first.version, state: "running" });
    });

    it("leaves the service running when the pull or the copy fails", async () => {
      release("1.1.0", "b");
      docker.failPull = true;
      await run();
      expect(docker.calls).toEqual([]);
      docker.failPull = false;
      docker.getArchive = async () => {
        throw new Error("disk full");
      };
      await run();
      expect(steps()).toContain("backup failed");
      expect(image()).toContain(first.digest);
      expect(manager.get(id)).toMatchObject({ version: first.version, state: "running" });
    });

    it("is refused before anything stops when the new version asks for more", async () => {
      release("1.1.0", "b", (e) => {
        const model = e.manifest.inputs.find((i) => i.type === "text")!;
        e.manifest.inputs.push({ ...model, key: "added", required: true, default: undefined });
      });
      await expect(manager.update(id)).rejects.toMatchObject({ code: "invalid_input" });
      expect(docker.calls).toEqual([]);
      await (
        await manager.update(id, { inputs: { added: "given" } })
      ).done;
      expect(manager.get(id)).toMatchObject({ version: "1.1.0", inputs: { added: "given" } });
    });

    it("is refused without a container: its data could not be copied", async () => {
      release("1.1.0", "b");
      docker.containers.delete(NAME);
      await expect(manager.update(id)).rejects.toMatchObject({ code: "container_missing" });
    });

    describe("cut short", () => {
      /** Sowel stops while the new version starts, its data already migrated. */
      const cut = async (status: string, health: string) => {
        release("1.1.0", "b");
        let reached = () => {};
        const started = new Promise<void>((r) => (reached = r));
        const works = docker.onStart;
        docker.onStart = (c) => {
          docker.content.set(NAME, { "database.db": "migrated" });
          c.status = status;
          c.health = health;
          docker.onStart = works;
          reached();
        };
        docker.inspect = ((inspect) => async (ref: string) => {
          // The operation of the Sowel that stopped never sees the end.
          if (hang) await new Promise(() => {});
          return inspect(ref);
        })(docker.inspect);
        let hang = false;
        void manager.update(id);
        await started;
        hang = true;
        await new Promise((r) => setTimeout(r, 5));
        manager.stop();
        hang = false;
        docker.lock = new OperationLock();
        manager = make();
        await manager.start();
      };

      it("keeps the new version when it turns out to work", async () => {
        await cut("running", "healthy");
        expect(manager.get(id)).toMatchObject({ version: "1.1.0", state: "running" });
        release("1.2.0", "c");
        await run();
        expect(docker.content.get(NAME)).toEqual({ "database.db": "migrated" });
      });

      it("otherwise starts nothing, and goes back with its data on Retry", async () => {
        await cut("exited", "");
        expect(manager.get(id)).toMatchObject({ state: "error", stateReason: "interrupted" });
        const code = "interrupted";
        await expect(manager.startInstance(id)).rejects.toMatchObject({ code });
        await expect(manager.update(id)).rejects.toMatchObject({ code });
        await expect(manager.reconfigure(id, { name: "x" })).rejects.toMatchObject({ code });
        await (
          await manager.recreate(id)
        ).done;
        expect(manager.get(id)).toMatchObject({ version: first.version, state: "running" });
        expect(docker.content.get(NAME)).toEqual({ "database.db": "v1" });
      });
    });

    it("a way back that fails can be taken again, the good copy intact", async () => {
      release("1.1.0", "b");
      const works = docker.onStart;
      docker.onStart = (c) => {
        docker.content.set(NAME, { "database.db": "migrated" });
        c.status = "restarting";
        c.restarts = 5;
      };
      const put = docker.putArchive;
      docker.putArchive = async () => {
        throw new Error("disk full");
      };
      await run();
      expect(manager.get(id).state).toBe("error");
      await manager.reconcile();
      expect(manager.get(id).state).toBe("error");
      await expect(manager.startInstance(id)).rejects.toMatchObject({ code: "interrupted" });
      await expect(manager.update(id)).rejects.toMatchObject({ code: "interrupted" });
      docker.putArchive = put;
      docker.onStart = works;
      await (
        await manager.recreate(id)
      ).done;
      expect(manager.get(id)).toMatchObject({ version: first.version, state: "running" });
      expect(docker.content.get(NAME)).toEqual({ "database.db": "v1" });
    });

    it("leaves a stopped service stopped", async () => {
      await manager.stopInstance(id);
      release("1.1.0", "b");
      await run();
      expect(manager.get(id)).toMatchObject({ version: "1.1.0", state: "stopped" });
      expect(docker.calls).not.toContain(`start ${NAME}`);

      release("1.2.0", "c");
      expect(manager.get(id).pendingUpdate).toBe("unproven");
      await expect(manager.update(id)).rejects.toMatchObject({ code: "update_unproven" });
      const works = docker.onStart;
      docker.onStart = (c) => {
        docker.content.set(NAME, { "database.db": "migrated" });
        c.status = "running";
        c.health = "unhealthy";
      };
      expect((await manager.startInstance(id)).state).toBe("unhealthy");
      docker.onStart = works;
      await (
        await manager.recreate(id)
      ).done;
      expect(manager.get(id)).toMatchObject({ version: first.version, state: "stopped" });
      expect(docker.content.get(NAME)).toEqual({ "database.db": "v1" });
    });

    it("its first good run after that settles the update", async () => {
      await manager.stopInstance(id);
      release("1.1.0", "b");
      await run();
      expect((await manager.startInstance(id)).state).toBe("running");
      release("1.2.0", "c");
      await run();
      expect(manager.get(id).version).toBe("1.2.0");
    });

    it("a version that changes only its manifest settles too", async () => {
      await manager.stopInstance(id);
      release("1.1.0", "b", (e) => (e.digest = first.digest));
      await run();
      await manager.startInstance(id);
      docker.content.set(NAME, { "database.db": "more devices" });
      await (
        await manager.recreate(id)
      ).done;
      expect(manager.get(id).version).toBe("1.1.0");
      expect(docker.content.get(NAME)).toEqual({ "database.db": "more devices" });
    });

    it("pulls the previous image again when it was cleaned up", async () => {
      release("1.1.0", "b");
      const works = docker.onStart;
      docker.onStart = (c) => {
        if (!c.options.Image.includes("b".repeat(64))) return works(c);
        docker.pulled = [];
        c.status = "restarting";
        c.restarts = 5;
      };
      await run();
      expect(docker.pulled).toEqual([`${first.image}@${first.digest}`]);
      expect(manager.get(id).state).toBe("running");
    });
  });

  describe("backup and restore", () => {
    const NAME = "sowel-zigbee2mqtt";
    let id: string;
    let broker: string;
    let saved: string;
    const restoreDir = () => join(snapshotDir, "restore");
    beforeEach(async () => {
      broker = await installBroker();
      const op = await manager.install(z2m(broker));
      await op.done;
      id = op.instance.id;
      docker.content.set(NAME, { "database.db": "network", "log/a": "x" });
      docker.readRunning = true;
      saved = join(snapshotDir, "export");
      docker.calls = [];
    });
    /** Another machine: nothing in Docker, the archive's data waiting. */
    const elsewhere = async () => {
      await manager.exportData(saved);
      docker = new FakeDocker();
      cpSync(saved, restoreDir(), { recursive: true });
      manager.stop();
      manager = make();
    };

    it("copies each service without stopping it, and names what it leaves out", async () => {
      const report = await manager.exportData(saved);
      expect(new Set(report)).toEqual(
        new Set([
          { id: broker, name: "Mosquitto", files: ["0.tar"], left: null },
          { id, name: "Maison", files: ["0.tar"], left: null },
        ]),
      );
      expect(docker.calls).toEqual([]);

      docker.containers.delete("sowel-mosquitto");
      docker.getArchive = async () => {
        throw new Error("daemon gone");
      };
      const second = await manager.exportData(join(snapshotDir, "export2"));
      expect(Object.fromEntries(second.map((r) => [r.name, r.left]))).toEqual({
        Mosquitto: "no_container",
        Maison: "failed",
      });
    });

    it("comes back on another machine, with its network", async () => {
      await elsewhere();
      await manager.start();
      expect(docker.content.get(NAME)).toEqual({ "database.db": "network" });
      expect(manager.get(id)).toMatchObject({ state: "running", name: "Maison" });
      expect(manager.get(broker).state).toBe("running");
      expect(existsSync(restoreDir())).toBe(false);
    });

    it("keeps the data of a machine that still has the service", async () => {
      await manager.exportData(saved);
      cpSync(saved, restoreDir(), { recursive: true });
      docker.content.set(NAME, { "database.db": "newer" });
      await manager.start();
      expect(docker.content.get(NAME)).toEqual({ "database.db": "newer" });
      expect(docker.calls).toEqual([]);
      expect(existsSync(restoreDir())).toBe(false);
    });

    it("saved in the middle of an update, comes back as before it", async () => {
      await manager.stopInstance(id);
      const entry = entries.find((e) => e.id === "zigbee2mqtt")!;
      const { version } = entry;
      entry.version = "9.0.0";
      entry.digest = `sha256:${"b".repeat(64)}`;
      docker.putArchive = async () => {
        throw new Error("disk full");
      };
      docker.createContainer = async () => {
        docker.content.set(NAME, { "database.db": "migrated" });
        throw new Error("refused");
      };
      await (
        await manager.update(id)
      ).done;
      await elsewhere();
      await manager.start();
      expect(manager.get(id)).toMatchObject({ version, state: "stopped" });
      expect(docker.content.get(NAME)).toEqual({ "database.db": "network" });
    });

    it("waits for the dongle, its data already in place", async () => {
      await elsewhere();
      docker.plugged = [];
      await manager.start();
      expect(manager.get(id)).toMatchObject({
        state: "needs_attention",
        stateReason: "device_missing",
      });
      expect(docker.content.get(NAME)).toEqual({ "database.db": "network" });
      docker.plugged = [DONGLE];
      expect((await manager.startInstance(id)).state).toBe("running");
    });

    it("does not start an empty network when the archive has no data", async () => {
      await elsewhere();
      rmSync(join(restoreDir(), id), { recursive: true });
      await manager.start();
      expect(manager.get(id)).toMatchObject({ state: "error", stateReason: "data_lost" });
      expect(docker.volumes.has(`${NAME}-data`)).toBe(false);
      expect(manager.get(broker).state).toBe("running");
    });

    it("leaves a foreign container alone, and restores once it is gone", async () => {
      await elsewhere();
      docker.containers.set(NAME, {
        id: "foreign",
        options: { Labels: {}, HostConfig: {} },
        files: new Map(),
        status: "running",
        error: "",
        health: "",
        restarts: 0,
      });
      await manager.start();
      expect(manager.get(id)).toMatchObject({
        state: "needs_attention",
        stateReason: "foreign_container",
      });
      expect(docker.containers.get(NAME)!.id).toBe("foreign");
      expect(existsSync(join(restoreDir(), id))).toBe(true);
      docker.containers.delete(NAME);
      await (
        await manager.recreate(id)
      ).done;
      expect(manager.get(id).state).toBe("running");
      expect(docker.content.get(NAME)).toEqual({ "database.db": "network" });
    });

    it("cut short while the data goes in, starts again from the copy", async () => {
      await elsewhere();
      const put = docker.putArchive;
      let reached = () => {};
      const loading = new Promise<void>((r) => (reached = r));
      docker.putArchive = (ref, path, source) => {
        if (!ref.includes("zigbee2mqtt")) return put(ref, path, source);
        docker.content.set(NAME, { "database.db": "half" });
        reached();
        return new Promise(() => {});
      };
      void manager.start();
      await loading;
      manager.stop();
      docker.lock = new OperationLock();
      docker.putArchive = put;
      docker.content.delete(NAME);
      manager = make();
      await manager.start();
      expect(docker.content.get(NAME)).toEqual({ "database.db": "network" });
      expect(manager.get(id).state).toBe("running");
      expect(existsSync(restoreDir())).toBe(false);
    });

    it("refuses a damaged copy before it makes anything", async () => {
      await elsewhere();
      writeFileSync(join(restoreDir(), id, "0.tar"), "not a tar at all".repeat(60));
      await manager.start();
      expect(manager.get(id).state).toBe("error");
      expect(docker.volumes.has(`${NAME}-data`)).toBe(false);
      expect(existsSync(join(restoreDir(), id))).toBe(true);
    });

    it("saves again what still waits to be restored", async () => {
      await elsewhere();
      docker.isAvailable = () => false;
      const report = await manager.exportData(join(snapshotDir, "again"));
      expect(report.every((r) => r.left === null)).toBe(true);
      expect(existsSync(join(snapshotDir, "again", id, "0.tar"))).toBe(true);
    });

    it("on the same machine, a backup from mid-update brings no old data back", async () => {
      const row = db.prepare("SELECT * FROM managed_service_instances WHERE id = ?").get(id) as any;
      const before = JSON.parse(row.entry);
      const entry = entries.find((e) => e.id === "zigbee2mqtt")!;
      entry.version = "9.0.0";
      entry.digest = `sha256:${"b".repeat(64)}`;
      docker.readRunning = false;
      await (
        await manager.update(id)
      ).done;
      docker.content.set(NAME, { "database.db": "more devices" });
      const { name, inputs, secrets, external } = row;
      const rollback = {
        name,
        entry: before,
        inputs: JSON.parse(inputs),
        secrets: JSON.parse(secrets),
        external: JSON.parse(external),
        links: { "mqtt-broker": broker },
        wasStopped: false,
      };
      db.prepare(
        "UPDATE managed_service_instances SET entry = ?, rollback = ?, state = 'updating' WHERE id = ?",
      ).run(JSON.stringify({ ...before, version: "8.0.0" }), JSON.stringify(rollback), id);
      mkdirSync(restoreDir());
      manager.stop();
      manager = make();
      await manager.start();
      expect(manager.get(id)).toMatchObject({ version: "9.0.0", state: "running" });
      await (
        await manager.recreate(id)
      ).done;
      expect(manager.get(id).version).toBe("9.0.0");
      expect(docker.content.get(NAME)).toEqual({ "database.db": "more devices" });
    });

    it("asking for new data while another operation runs gives up nothing", async () => {
      await elsewhere();
      docker.failPull = true;
      await manager.start();
      const release = docker.lock.acquire("another service");
      await expect(manager.recreate(id, { newData: true })).rejects.toThrow();
      release();
      docker.failPull = false;
      await (
        await manager.recreate(id)
      ).done;
      expect(docker.content.get(NAME)).toEqual({ "database.db": "network" });
    });

    it("a volume found after a clean failure is never taken for a half restore", async () => {
      await elsewhere();
      const labels = { "org.sowel.instance": id };
      events = [];
      // Docker did not see it at boot, nor at the first look.
      const inspectVolume = docker.inspectVolume;
      docker.inspectVolume = async (name) => {
        const preparing = events.some(
          (e) =>
            e.type === "service.operation.progress" && e.instanceId === id && e.step === "prepare",
        );
        return preparing || !name.startsWith(NAME) ? inspectVolume(name) : null;
      };
      docker.volumes.set(`${NAME}-data`, labels);
      docker.content.set(NAME, { "database.db": "newer" });
      await manager.start();
      expect(manager.get(id).state).toBe("error");
      expect(existsSync(join(restoreDir(), `${id}.started`))).toBe(false);
      docker.inspectVolume = inspectVolume;
      await (
        await manager.recreate(id)
      ).done;
      expect(docker.content.get(NAME)).toEqual({ "database.db": "newer" });
    });

    it("a restore that fails leaves nothing half done, and can be tried again", async () => {
      await elsewhere();
      const put = docker.putArchive;
      docker.putArchive = async () => {
        throw new Error("disk full");
      };
      await manager.start();
      expect(manager.get(id).state).toBe("error");
      expect(docker.volumes.size).toBe(0);
      docker.putArchive = put;
      await (
        await manager.recreate(id)
      ).done;
      expect(docker.content.get(NAME)).toEqual({ "database.db": "network" });
    });
  });

  describe("a change that does not concern the others", () => {
    it("a new name touches no container", async () => {
      const id = await installBroker();
      docker.calls = [];
      await (
        await manager.reconfigure(id, { name: "Broker" })
      ).done;
      expect(manager.get(id).name).toBe("Broker");
      expect(docker.calls).toEqual([]);
    });

    it("opening the broker to the LAN leaves Zigbee2MQTT running", async () => {
      const broker = await installBroker();
      await (
        await manager.install(z2m(broker))
      ).done;
      docker.calls = [];
      await (
        await manager.reconfigure(broker, { inputs: { lan: true } })
      ).done;
      expect(docker.calls.some((c) => c.includes("zigbee2mqtt"))).toBe(false);
    });

    it("a refused change keeps the previous name", async () => {
      const op = await manager.install(z2m(await installBroker()));
      await op.done;
      docker.plugged = [];
      await (
        await manager.reconfigure(op.instance.id, { name: "New", inputs: { adapter: "ember" } })
      ).done;
      expect(manager.get(op.instance.id).name).toBe("Maison");
    });
  });

  describe("data that cannot be rebuilt", () => {
    const uninstalled = async () => {
      const broker = await installBroker();
      const op = await manager.install(z2m(broker));
      await op.done;
      await (
        await manager.uninstall(op.instance.id)
      ).done;
      return broker;
    };

    it("is never reused without asking", async () => {
      const broker = await uninstalled();
      await expect(manager.install(z2m(broker))).rejects.toMatchObject({
        code: "kept_data",
        details: { kept: [{ containerName: "sowel-zigbee2mqtt", name: "Maison" }] },
      });
      await expect(manager.install(z2m(broker, { keptData: "other" }))).rejects.toMatchObject({
        code: "unknown_kept_data",
      });
      const fresh = await manager.install(z2m(broker, { keptData: "new" }));
      await fresh.done;
      expect(fresh.instance.containerName).toBe("sowel-zigbee2mqtt-2");
      expect(docker.volumes.size).toBe(3);
    });

    it("tells two of one name apart by their date, always in that order", async () => {
      const broker = await uninstalled();
      const again = await manager.install(z2m(broker, { keptData: "new" }));
      await again.done;
      await (
        await manager.uninstall(again.instance.id)
      ).done;
      docker.volumeDates.set("sowel-zigbee2mqtt-data", "2026-12-24T10:00:00Z");
      docker.volumeDates.set("sowel-zigbee2mqtt-2-data", "2026-03-01T10:00:00Z");
      await expect(manager.install(z2m(broker))).rejects.toMatchObject({
        details: {
          kept: [
            { containerName: "sowel-zigbee2mqtt-2", createdAt: "2026-03-01T10:00:00Z" },
            { containerName: "sowel-zigbee2mqtt", createdAt: "2026-12-24T10:00:00Z" },
          ],
        },
      });
    });

    it("comes back when it is chosen", async () => {
      const broker = await uninstalled();
      const op = await manager.install(z2m(broker, { keptData: "sowel-zigbee2mqtt" }));
      await op.done;
      expect(op.instance.containerName).toBe("sowel-zigbee2mqtt");
      expect(docker.volumes.size).toBe(2);
    });

    it("once lost, is not replaced by an empty volume without a word", async () => {
      const op = await manager.install(z2m(await installBroker()));
      await op.done;
      const id = op.instance.id;
      docker.containers.delete("sowel-zigbee2mqtt");
      docker.volumes.delete("sowel-zigbee2mqtt-data");
      await expect(manager.recreate(id)).rejects.toMatchObject({ code: "data_lost" });
      expect(docker.volumes.has("sowel-zigbee2mqtt-data")).toBe(false);
      await (
        await manager.recreate(id, { newData: true })
      ).done;
      expect(manager.get(id).state).toBe("running");
    });

    it("an instance never started is not started by a recreate", async () => {
      const op = await manager.install(z2m(await installBroker(), { start: false }));
      await op.done;
      docker.containers.delete("sowel-zigbee2mqtt");
      docker.calls = [];
      await (
        await manager.recreate(op.instance.id)
      ).done;
      expect(manager.get(op.instance.id).state).toBe("stopped");
      expect(docker.calls).not.toContain("start sowel-zigbee2mqtt");
    });
  });

  it("links the plugins asked for, and a failure there keeps the service", async () => {
    const linkAll = vi.fn(async () => {
      throw new Error("unknown plugin");
    });
    const push = vi.fn(async () => {});
    const follow = vi.fn(async () => {});
    manager.attachWiring({ linkAll, push, follow, pluginsOf: () => [] });
    const op = await manager.install({
      serviceId: "mosquitto",
      name: "Mosquitto",
      plugins: ["zigbee2mqtt"],
    });
    await op.done;
    expect(linkAll).toHaveBeenCalledWith("zigbee2mqtt", op.instance.id);
    expect(steps().at(-1)).toBe("wire failed");
    expect(manager.get(op.instance.id).state).toBe("running");
    await (
      await manager.reconfigure(op.instance.id, { inputs: { lan: true } })
    ).done;
    expect(push).toHaveBeenCalledWith(op.instance.id);
  });

  it("keeps a failed install it could not clean up, with its first cause", async () => {
    docker.onStart = () => {
      throw new Error("port is already allocated");
    };
    docker.remove = async () => {
      throw new Error("daemon restarting");
    };
    const id = await installBroker();
    expect(manager.get(id)).toMatchObject({ state: "stopped" });
    expect(steps()).toContain("start failed");
    expect(docker.volumes.size).toBe(1);
  });

  it("refuses an entry a backup was edited to carry", async () => {
    const id = await installBroker();
    const entry = { ...entries.find((e) => e.id === "mosquitto")!, owner: "someone" };
    db.prepare("UPDATE managed_service_instances SET entry = ?").run(JSON.stringify(entry));
    docker.calls = [];
    await (
      await manager.recreate(id)
    ).done;
    expect(steps()).toContain("pull failed");
    expect(docker.calls).toEqual([]);
  });

  describe("uninstall", () => {
    it("is refused while another service uses it, and names it", async () => {
      const broker = await installBroker();
      const op = await manager.install(z2m(broker));
      await op.done;
      await expect(manager.uninstall(broker)).rejects.toThrow(/Maison/);
      await (
        await manager.uninstall(op.instance.id)
      ).done;
      await (
        await manager.uninstall(broker, { deleteData: true })
      ).done;
      expect(manager.list()).toEqual([]);
      expect([...docker.volumes.keys()]).toEqual(["sowel-zigbee2mqtt-data"]);
    });

    it("asks for the name before it deletes a Zigbee network", async () => {
      const op = await manager.install(z2m(await installBroker()));
      await op.done;
      const id = op.instance.id;
      await expect(
        manager.uninstall(id, { deleteData: true, confirmName: "maison" }),
      ).rejects.toMatchObject({ code: "confirm_name" });
      await (
        await manager.uninstall(id, { deleteData: true, confirmName: "Maison" })
      ).done;
      expect(docker.volumes.has("sowel-zigbee2mqtt-data")).toBe(false);
    });
  });

  describe("watching", () => {
    it("follows a container stopped, removed and unplugged from the host", async () => {
      const op = await manager.install(z2m(await installBroker()));
      await op.done;
      const id = op.instance.id;
      await manager.start();
      const container = docker.containers.get("sowel-zigbee2mqtt")!;

      container.status = "exited";
      docker.emit("die", id);
      await vi.waitFor(() => expect(manager.get(id).state).toBe("stopped"));

      container.error = "error gathering device information while adding custom device";
      await manager.reconcile();
      expect(manager.get(id)).toMatchObject({
        state: "needs_attention",
        stateReason: "device_missing",
      });

      docker.plugged = [];
      await expect(manager.startInstance(id)).rejects.toMatchObject({ code: "device_missing" });
      docker.plugged = [DONGLE];
      expect((await manager.startInstance(id)).state).toBe("running");

      docker.containers.delete("sowel-zigbee2mqtt");
      docker.emit("destroy", id);
      await vi.waitFor(() => expect(manager.get(id).state).toBe("missing"));
      await (
        await manager.recreate(id)
      ).done;
      expect(manager.get(id).state).toBe("running");
      expect(docker.volumes.has("sowel-zigbee2mqtt-data")).toBe(true);
    });

    it("raises one alarm for a restart loop, and ends it once it holds", async () => {
      const id = await installBroker();
      await manager.start();
      vi.useFakeTimers();
      const alarms = () =>
        events.filter((e) => e.type.startsWith("system.alarm")).map((e) => e.type);
      for (let i = 0; i < 5; i++) docker.emit("die", id);
      await vi.advanceTimersByTimeAsync(1);
      expect(alarms()).toEqual([]);
      for (let i = 0; i < 4; i++) docker.emit("die", id);
      await vi.advanceTimersByTimeAsync(1);
      expect(manager.get(id)).toMatchObject({ state: "unhealthy", stateReason: "restart_loop" });
      expect(alarms()).toEqual(["system.alarm.raised"]);
      await vi.advanceTimersByTimeAsync(11 * 60_000);
      await manager.reconcile();
      expect(alarms()).toEqual(["system.alarm.raised", "system.alarm.resolved"]);
    });

    it("raises one alarm for a service that stays down, unless the admin stopped it", async () => {
      const id = await installBroker();
      await manager.start();
      vi.useFakeTimers();
      const alarms = () =>
        events.flatMap((e) => ("alarmId" in e ? [`${e.type} ${e.alarmId}`] : []));
      const raised = `system.alarm.raised service-down:${id}`;
      const resolved = `system.alarm.resolved service-down:${id}`;
      const { containerName } = manager.get(id);
      const wait = async (minutes: number) => {
        await vi.advanceTimersByTimeAsync(minutes * 60_000);
        await manager.reconcile();
      };

      // Back within the two minutes: a restart, not a fault.
      await docker.stop(containerName);
      docker.emit("die", id);
      await vi.advanceTimersByTimeAsync(60_000);
      await docker.start(containerName);
      await wait(3);
      expect(alarms()).toEqual([]);

      await docker.stop(containerName);
      docker.emit("die", id);
      await wait(5);
      expect(alarms()).toEqual([raised]);
      await docker.start(containerName);
      await wait(1);
      expect(alarms()).toEqual([raised, resolved]);

      const stopping = manager.stopInstance(id);
      await vi.advanceTimersByTimeAsync(1000);
      await stopping;
      await wait(5);
      expect(alarms()).toEqual([raised, resolved]);
    });

    it("ends the restart-loop alarm when the service is uninstalled", async () => {
      const id = await installBroker();
      await manager.start();
      for (let i = 0; i < 9; i++) docker.emit("die", id);
      await vi.waitFor(() => expect(manager.get(id).stateReason).toBe("restart_loop"));
      await (
        await manager.uninstall(id)
      ).done;
      expect(events.filter((e) => e.type === "system.alarm.resolved")).toHaveLength(1);
    });

    it("does not take a container left without its files for a stopped one", async () => {
      const id = await installBroker();
      db.prepare("UPDATE managed_service_instances SET state = 'installing'").run();
      docker.containers.get("sowel-mosquitto")!.status = "created";
      await manager.start();
      expect(manager.get(id)).toMatchObject({ state: "error", stateReason: "interrupted" });
      await expect(manager.startInstance(id)).rejects.toMatchObject({ code: "interrupted" });
      await (
        await manager.recreate(id)
      ).done;
      expect(manager.get(id).state).toBe("running");
    });

    it("follows the services once a late Docker answers", async () => {
      const id = await installBroker();
      vi.useFakeTimers();
      const info = docker.engineInfo;
      docker.engineInfo = async () => {
        throw new Error("not yet");
      };
      await manager.start();
      docker.containers.get("sowel-mosquitto")!.status = "exited";
      expect(manager.get(id).state).toBe("running");
      docker.engineInfo = info;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(manager.get(id).state).toBe("stopped");
    });

    it("says an install was interrupted, and can make it again", async () => {
      const id = await installBroker();
      db.prepare("UPDATE managed_service_instances SET state = 'installing'").run();
      docker.containers.clear();
      await manager.start();
      expect(manager.get(id)).toMatchObject({ state: "error", stateReason: "interrupted" });
      expect(docker.containers.size).toBe(0);
      await (
        await manager.recreate(id)
      ).done;
      expect(manager.get(id).state).toBe("running");
    });
  });

  describe("where Sowel runs", () => {
    it("on the default bridge: a network of its own, joined again at each boot", async () => {
      docker.self_ = { ...docker.self_!, compose: null, networks: ["bridge"] };
      await installBroker();
      const { options } = docker.containers.get("sowel-mosquitto")!;
      expect(options.HostConfig.NetworkMode).toBe("sowel-services");
      docker.calls = [];
      await manager.start();
      expect(docker.calls).toEqual(["connect sowel-c sowel-services"]);
    });

    it("on the host network: reached on 127.0.0.1, and services by name", async () => {
      docker.self_ = { ...docker.self_!, networkMode: "host", networks: ["host"] };
      const id = await installBroker();
      const url = (who: "sowel" | "service") => manager.provided(id, "mqtt-broker", who).url;
      expect(url("sowel")).toMatch(/^mqtt:\/\/127\.0\.0\.1:\d+$/);
      expect(url("service")).toBe("mqtt://sowel-mosquitto:1883");
    });
  });

  describe("a service that calls Sowel's API (spec 240)", () => {
    const asksForSowel = (network: "sowel" | "host") => {
      const { manifest } = entries.find((e) => e.id === "mosquitto")!;
      manifest.sowelApi = true;
      manifest.network = network;
      manifest.env = { SOWEL_URL: "{{sowel.url}}" };
    };
    const failure = async () => {
      const op = await manager.install({ serviceId: "mosquitto", name: "M" });
      await op.done;
    };
    const failed = () =>
      events.flatMap((e) =>
        e.type === "service.operation.progress" && e.status === "failed" ? [e.message] : [],
      )[0] ?? "";

    it("a bridge service reaches Sowel by its container name", async () => {
      asksForSowel("sowel");
      await installBroker();
      expect(envOf("sowel-mosquitto")).toContain("SOWEL_URL=http://sowel:3000");
    });

    it("refuses a bridge service when Sowel is on the host network", async () => {
      asksForSowel("sowel");
      docker.self_ = { ...docker.self_!, networkMode: "host", networks: ["host"] };
      await failure();
      expect(manager.list()).toEqual([]);
      expect(failed()).toMatch(/host network: a bridge service cannot reach it/);
    });

    it("refuses a bridge service when Sowel is not in Docker", async () => {
      asksForSowel("sowel");
      docker.self_ = null;
      await failure();
      expect(manager.list()).toEqual([]);
      expect(failed()).toMatch(/not in Docker/);
    });

    it("a host service reaches the published port on 127.0.0.1", async () => {
      asksForSowel("host");
      docker.self_ = {
        ...docker.self_!,
        publishedPorts: [{ container: 3000, protocol: "tcp", host: 8080, hostIp: "0.0.0.0" }],
      };
      await installBroker();
      expect(envOf("sowel-mosquitto")).toContain("SOWEL_URL=http://127.0.0.1:8080");
    });

    it("a host service: a port bound to 127.0.0.1 or with no address is fine", async () => {
      asksForSowel("host");
      docker.self_ = {
        ...docker.self_!,
        publishedPorts: [{ container: 3000, protocol: "tcp", host: 8081, hostIp: "127.0.0.1" }],
      };
      await installBroker();
      expect(envOf("sowel-mosquitto")).toContain("SOWEL_URL=http://127.0.0.1:8081");
    });

    it("a host service on the host network, or with Sowel outside Docker, uses Sowel's own port", async () => {
      asksForSowel("host");
      docker.self_ = { ...docker.self_!, networkMode: "host", networks: ["host"] };
      await installBroker();
      expect(envOf("sowel-mosquitto")).toContain("SOWEL_URL=http://127.0.0.1:3000");
    });

    it("a host service outside Docker uses Sowel's own port", async () => {
      asksForSowel("host");
      docker.self_ = null;
      await installBroker();
      expect(envOf("sowel-mosquitto")).toContain("SOWEL_URL=http://127.0.0.1:3000");
    });

    it("refuses a host service when no published port matches", async () => {
      asksForSowel("host");
      docker.self_ = {
        ...docker.self_!,
        publishedPorts: [{ container: 9000, protocol: "tcp", host: 9000 }],
      };
      await failure();
      expect(manager.list()).toEqual([]);
      expect(failed()).toMatch(/not published on the host's loopback/);
    });

    it("refuses a host service when the port is bound to one address only", async () => {
      asksForSowel("host");
      docker.self_ = {
        ...docker.self_!,
        publishedPorts: [{ container: 3000, protocol: "tcp", host: 3000, hostIp: "192.168.1.5" }],
      };
      await failure();
      expect(manager.list()).toEqual([]);
      expect(failed()).toMatch(/not published on the host's loopback/);
    });

    it("an entry without the flag has no sowel.url", async () => {
      const { manifest } = entries.find((e) => e.id === "mosquitto")!;
      manifest.env = { SOWEL_URL: "{{sowel.url}}" };
      await installBroker().catch(() => {});
      expect(docker.containers.has("sowel-mosquitto")).toBe(false);
    });
  });

  describe("the API token of a service (spec 269)", () => {
    let users: UserManager;
    let auth: AuthService;
    let admin: string;
    let other: string;
    let logs: LogRingBuffer;

    beforeEach(async () => {
      logs = new LogRingBuffer(500);
      const traced = createLogger("silent", logs).logger;
      users = new UserManager(db, logger);
      auth = new AuthService(
        db,
        users,
        new MfaService(db, users, logger),
        { secret: "s", accessTtl: 60, refreshTtl: 60 },
        traced,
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
      admin = await add("first");
      other = await add("second");
      manager = make({ tokens: auth, logger: traced });
      asks("{{sowel.token}}");
    });
    const asks = (template?: string) => {
      const { manifest } = entries.find((e) => e.id === "mosquitto")!;
      manifest.sowelApi = template !== undefined;
      manifest.env = template ? { TOKEN: template } : {};
    };
    const install = async (userId?: string) => {
      const op = await manager.install({ serviceId: "mosquitto", name: "M" }, userId);
      await op.done;
      return op.instance.id;
    };
    const tokens = () =>
      db.prepare("SELECT id, user_id, name, scope FROM api_tokens").all() as Array<
        Record<string, string>
      >;
    const given = () => envOf("sowel-mosquitto")[0].slice("TOKEN=".length);
    const failNextStart = () => {
      const works = docker.onStart;
      docker.onStart = () => {
        docker.onStart = works;
        throw new Error("does not start");
      };
    };

    it("an entry without the flag gets none", async () => {
      asks();
      await install(other);
      expect(tokens()).toEqual([]);
    });

    it("an entry with the flag but no placeholder gets none", async () => {
      asks("{{instance.name}}");
      await install(other);
      expect(tokens()).toEqual([]);
    });

    it("makes one assistant token, owned by who installs, and keeps it", async () => {
      const id = await install(other);
      const token = given();
      expect(tokens()).toMatchObject([{ user_id: other, name: "service: M", scope: "assistant" }]);
      expect(auth.verifyApiToken(token)?.scope).toBe("assistant");

      await (
        await manager.recreate(id, {}, admin)
      ).done;
      await (
        await manager.reconfigure(id, { name: "N" }, admin)
      ).done;
      const { manifest } = entries.find((e) => e.id === "mosquitto")!;
      const entry = entries.find((e) => e.id === "mosquitto")!;
      entry.version = "99.0.0";
      manifest.env = { TOKEN: "{{sowel.token}}" };
      await (
        await manager.update(id, {}, admin)
      ).done;
      expect(manager.get(id).version).toBe("99.0.0");
      expect(given()).toBe(token);
      expect(tokens()).toHaveLength(1);
    });

    it("falls back to the first active administrator when nobody asked", async () => {
      await install();
      expect(tokens()).toMatchObject([{ user_id: admin }]);
    });

    it.each(["deleted", "owner disabled", "wrong scope"])(
      "replaces a token that is %s, leaving only the new one",
      async (why) => {
        const id = await install(other);
        const [old] = tokens();
        const first = given();
        if (why === "deleted") auth.deleteApiToken(old.id, other);
        if (why === "wrong scope") db.prepare("UPDATE api_tokens SET scope = NULL").run();
        if (why === "owner disabled") {
          users.updateUser(other, { displayName: "second", role: "admin", enabled: false });
        }
        await (
          await manager.recreate(id, {}, admin)
        ).done;
        expect(given()).not.toBe(first);
        expect(tokens()).toMatchObject([{ user_id: admin, scope: "assistant" }]);
        expect(tokens()).toHaveLength(1);
      },
    );

    it("keeps the one live token through an update that is undone", async () => {
      const id = await install(other);
      const token = given();
      entries.find((e) => e.id === "mosquitto")!.version = "99.0.0";
      failNextStart();
      await (
        await manager.update(id, {}, admin)
      ).done;
      expect(manager.get(id).version).not.toBe("99.0.0");
      expect(given()).toBe(token);
      expect(tokens()).toHaveLength(1);
    });

    it("has one live token, the one given, when an update replacing a deleted one is undone", async () => {
      const id = await install(other);
      const first = given();
      auth.deleteApiToken(tokens()[0].id, other);
      entries.find((e) => e.id === "mosquitto")!.version = "99.0.0";
      failNextStart();
      await (
        await manager.update(id, {}, admin)
      ).done;
      expect(manager.get(id).version).not.toBe("99.0.0");
      expect(tokens()).toHaveLength(1);
      expect(given()).not.toBe(first);
      expect(auth.verifyApiToken(given())?.userId).toBe(admin);
    });

    it("keeps the current token when restored in the middle of an update", async () => {
      const id = await install(other);
      const token = given();
      entries.find((e) => e.id === "mosquitto")!.version = "99.0.0";
      docker.createContainer = async () => {
        throw new Error("refused");
      };
      await (
        await manager.update(id, {}, admin)
      ).done;
      expect(manager.get(id).state).toBe("error");
      const { rollback } = db.prepare("SELECT rollback FROM managed_service_instances").get() as {
        rollback: string;
      };
      expect(rollback).not.toContain("$sowel");

      const saved = join(snapshotDir, "export");
      await manager.exportData(saved);
      cpSync(saved, join(snapshotDir, "restore"), { recursive: true });
      docker = new FakeDocker();
      manager.stop();
      manager = make({ tokens: auth });
      await manager.start();

      expect(manager.get(id)).toMatchObject({ state: "running", pendingUpdate: null });
      expect(given()).toBe(token);
      expect(tokens()).toHaveLength(1);
    });

    it("keeps the token of an unknown container when Sowel stops meanwhile (#1652)", async () => {
      await install(other);
      docker.containers.get("sowel-mosquitto")!.options.Labels["org.sowel.token-id"] = "unknown";
      const { inspect } = docker;
      let inspected = false;
      docker.inspect = async (name) => {
        const seen = await inspect(name);
        manager.stop();
        inspected = true;
        return seen;
      };
      await manager.start();
      expect(inspected).toBe(true);
      expect(tokens()).toHaveLength(1);
    });

    it("a token made again by a restart belongs to who restarts, not to an earlier admin", async () => {
      const third = (
        await users.createUser({
          username: "third",
          displayName: "third",
          password: "password-1234",
          role: "admin",
        })
      ).id;
      const op = await manager.install(
        { serviceId: "mosquitto", name: "M", inputs: { lan: true } },
        admin,
      );
      await op.done;
      const id = op.instance.id;
      await (
        await manager.reconfigure(id, { name: "N" }, other)
      ).done;
      docker.portsTaken = true;
      await expect(manager.restartInstance(id)).rejects.toMatchObject({ code: "port_taken" });
      docker.portsTaken = false;
      auth.deleteApiToken(tokens()[0].id, admin);

      await manager.restartInstance(id, third);
      expect(tokens()).toMatchObject([{ user_id: third }]);
    });

    it("revokes it when the new version asks for none", async () => {
      const id = await install(other);
      entries.find((e) => e.id === "mosquitto")!.version = "99.0.0";
      asks();
      await (
        await manager.update(id, {}, admin)
      ).done;
      expect(tokens()).toEqual([]);
    });

    it("revokes it at uninstall", async () => {
      const id = await install(other);
      await (
        await manager.uninstall(id)
      ).done;
      expect(tokens()).toEqual([]);
    });

    it("revokes it after a failed install", async () => {
      failNextStart();
      await install(other);
      expect(manager.list()).toEqual([]);
      expect(tokens()).toEqual([]);
    });

    it("revokes it at uninstall, even when a volume cannot be removed", async () => {
      const id = await install(other);
      docker.removeVolume = async () => {
        throw new Error("volume is in use");
      };
      await (
        await manager.uninstall(id, { deleteData: true, confirmName: "M" })
      ).done;
      expect(manager.get(id).state).toBe("error");
      expect(tokens()).toEqual([]);
    });

    it.each(["restart", "stop then start"])("a %s replaces a dead token", async (how) => {
      const id = await install(other);
      const first = given();
      auth.deleteApiToken(tokens()[0].id, other);
      if (how === "restart") await manager.restartInstance(id, admin);
      else {
        await manager.stopInstance(id);
        await manager.startInstance(id, admin);
      }
      expect(manager.get(id).state).toBe("running");
      expect(given()).not.toBe(first);
      expect(auth.verifyApiToken(given())?.userId).toBe(admin);
      expect(tokens()).toHaveLength(1);
    });

    it("a restart keeps the container while its token works", async () => {
      const id = await install(other);
      const before = docker.containers.get("sowel-mosquitto");
      await manager.restartInstance(id, admin);
      expect(docker.containers.get("sowel-mosquitto")).toBe(before);
    });

    const saveTables = () => {
      const copies = ["api_tokens", "managed_service_instances"].map((table) => ({
        table,
        rows: db.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, unknown>>,
      }));
      return () => {
        for (const { table, rows } of copies) {
          db.prepare(`DELETE FROM ${table}`).run();
          for (const row of rows) {
            const keys = Object.keys(row);
            db.prepare(
              `INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
            ).run(...Object.values(row));
          }
        }
      };
    };
    const restartSowel = async () => {
      manager.stop();
      manager = make({ tokens: auth });
      await manager.start();
    };

    it.each([true, false])(
      "an older database restored beside the container: a new token (running: %s)",
      async (running) => {
        const id = await install(other);
        const revoked = given();
        const goBackInTime = saveTables();
        auth.deleteApiToken(tokens()[0].id, other);
        await manager.restartInstance(id, other);
        const unknown = given();
        if (!running) await manager.stopInstance(id);

        goBackInTime();
        expect(auth.verifyApiToken(revoked)).not.toBeNull();
        await restartSowel();

        expect([revoked, unknown]).not.toContain(given());
        expect(auth.verifyApiToken(revoked)).toBeNull();
        expect(auth.verifyApiToken(given())?.scope).toBe("assistant");
        expect(tokens()).toHaveLength(1);
        expect(manager.get(id).state).toBe(running ? "running" : "stopped");
      },
    );

    it("a database from before the version that uses a token", async () => {
      asks();
      const id = await install(other);
      const goBackInTime = saveTables();
      asks("{{sowel.token}}");
      entries.find((e) => e.id === "mosquitto")!.version = "99.0.0";
      await (
        await manager.update(id, {}, other)
      ).done;
      const unknown = given();

      goBackInTime();
      mkdirSync(join(snapshotDir, "restore"), { recursive: true });
      await restartSowel();

      expect(manager.get(id)).toMatchObject({ version: "99.0.0", state: "running" });
      expect(given()).not.toBe(unknown);
      expect(auth.verifyApiToken(given())?.scope).toBe("assistant");
    });

    it("a start of Sowel does not bring back a token somebody deleted", async () => {
      await install(other);
      const first = given();
      auth.deleteApiToken(tokens()[0].id, other);
      await restartSowel();
      expect(given()).toBe(first);
      expect(tokens()).toEqual([]);
    });

    it("hides the token and the passwords a failing service wrote in its log", async () => {
      const { manifest } = entries.find((e) => e.id === "mosquitto")!;
      manifest.env = { TOKEN: "{{sowel.token}}", PASSWORD: "{{secrets.sowel}}" };
      docker.onStart = (c) => {
        c.status = "running";
        c.health = "starting";
        c.restarts = 99;
      };
      const real = new RealDockerHost(logger);
      let written: string[] = [];
      docker.logTail = (async (_: unknown, hidden: string[]) => {
        written = envOf("sowel-mosquitto").map((line) => line.split("=")[1]);
        const logs = async () => Buffer.from(`refused with ${written.join(" and ")}`);
        return real.logTail({ logs } as never, hidden);
      }) as never;
      const op = await manager.install({ serviceId: "mosquitto", name: "M" }, other);
      const failure = await op.failure;

      expect(written).toHaveLength(2);
      expect(failure?.message).toContain("refused with *** and ***");
      const shown = JSON.stringify([failure, events, logs.query({})]);
      for (const secret of written) expect(shown).not.toContain(secret);
    });

    it("shows it nowhere: views, list, revealed secrets, events, logs", async () => {
      const id = await install(other);
      const token = given();
      const shown = JSON.stringify([
        manager.get(id),
        manager.list(),
        manager.revealSecrets(id),
        events,
        logs.query({}),
      ]);
      expect(shown).toContain("API token created");
      expect(shown).not.toContain(token);
      expect(shown).not.toContain("$sowel");
    });

    it("marks its place in a manual install, and makes none", () => {
      const entry = entries.find((e) => e.id === "mosquitto")!;
      const { compose } = buildManualInstall(entry, {}, {});
      expect(compose).toContain(SOWEL_TOKEN_TO_FILL);
      expect(tokens()).toEqual([]);
    });
  });

  describe("reaching a service on the host network (spec 240)", () => {
    const hostBroker = async () => {
      entries.find((e) => e.id === "mosquitto")!.manifest.network = "host";
      return installBroker();
    };
    const address = (m: ServiceManager, id: string) => m.provided(id, "mqtt-broker", "sowel").url;

    it("through the gateway when Sowel is in a bridge network", async () => {
      docker.self_ = { ...docker.self_!, gateway: "172.18.0.1" };
      const id = await hostBroker();
      expect(address(manager, id)).toBe("mqtt://172.18.0.1:1883");
    });

    it("on 127.0.0.1 when Sowel is on the host network", async () => {
      docker.self_ = {
        ...docker.self_!,
        networkMode: "host",
        networks: ["host"],
        gateway: "1.2.3.4",
      };
      const id = await hostBroker();
      expect(address(manager, id)).toBe("mqtt://127.0.0.1:1883");
    });

    it("on 127.0.0.1 when Sowel runs outside Docker", async () => {
      docker.self_ = null;
      const id = await hostBroker();
      expect(address(manager, id)).toBe("mqtt://127.0.0.1:1883");
    });

    it("leaves a bridge-network service on its container name", async () => {
      docker.self_ = { ...docker.self_!, gateway: "172.18.0.1" };
      const id = await installBroker();
      expect(address(manager, id)).toBe("mqtt://sowel-mosquitto:1883");
    });

    it("gives no guess before it knows the host, and learns it at start", async () => {
      docker.self_ = { ...docker.self_!, gateway: "172.18.0.1" };
      const id = await hostBroker();
      const fresh = make();
      expect(() => address(fresh, id)).toThrow(/does not know yet/);
      await fresh.start();
      expect(address(fresh, id)).toBe("mqtt://172.18.0.1:1883");
      fresh.stop();
    });

    it("refuses when Sowel's bridge network has no gateway", async () => {
      docker.self_ = { ...docker.self_!, gateway: null };
      const id = await hostBroker();
      expect(() => address(manager, id)).toThrow(/does not know yet/);
    });

    it("asks again when Docker hangs on the first question at start", async () => {
      docker.self_ = { ...docker.self_!, gateway: "172.18.0.1" };
      const id = await hostBroker();
      const fresh = make();
      vi.useFakeTimers();
      let asked = 0;
      docker.self = () =>
        ++asked === 1 ? new Promise<never>(() => {}) : Promise.resolve(docker.self_);
      void fresh.start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(address(fresh, id)).toBe("mqtt://172.18.0.1:1883");
      fresh.stop();
    });

    it("keeps refusing, and carries on, when Docker does not answer about itself", async () => {
      const id = await hostBroker();
      const fresh = make();
      docker.self = async () => {
        throw new Error("socket hung up");
      };
      await expect(fresh.start()).resolves.toBeUndefined();
      expect(() => address(fresh, id)).toThrow(/does not know yet/);
      fresh.stop();
    });
  });
});

describe("deriveState", () => {
  const state = (over: object) => deriveState({ State: over } as any, false);
  it.each([
    [{ Status: "running" }, "running"],
    [{ Status: "running", Health: { Status: "starting" } }, "starting"],
    [{ Status: "running", Health: { Status: "unhealthy" } }, "unhealthy"],
    [{ Status: "restarting" }, "starting"],
    [{ Status: "created" }, "stopped"],
    [{ Status: "created", Error: "port is already allocated" }, "error"],
    [{ Status: "exited", ExitCode: 137 }, "stopped"],
  ])("%j is %s", (inspect, expected) => {
    expect(state(inspect).state).toBe(expected);
  });

  it("never says running with a port that did not open", () => {
    const seen = (ports: object) =>
      deriveState(
        {
          State: { Status: "running", Health: { Status: "healthy" } },
          HostConfig: { PortBindings: { "1883/tcp": [{ HostPort: "1883" }] } },
          NetworkSettings: { Ports: ports },
        } as any,
        false,
      );
    expect(seen({ "1883/tcp": [] })).toEqual({ state: "unhealthy", reason: "port_closed" });
    expect(seen({ "1883/tcp": [{ HostPort: "1883" }] }).state).toBe("running");
  });
});
