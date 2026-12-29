import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { hostname } from "node:os";
import { PassThrough } from "node:stream";
import type Dockerode from "dockerode";
import { DockerHost } from "./docker-host.js";
import { OperationInProgressError, OperationLock } from "./operation-lock.js";
import { UpdateManager } from "../core/update-manager.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import type { BackupManager } from "../backup/backup-manager.js";

const logger = createLogger("silent").logger;
const host = (docker: unknown) => new DockerHost(logger, async () => docker as Dockerode);
const status = (statusCode: number) => Object.assign(new Error(String(statusCode)), { statusCode });

describe("OperationLock", () => {
  it("refuses a second operation, and names the first", () => {
    const lock = new OperationLock();
    const release = lock.acquire("Sowel update");
    expect(() => lock.acquire("Mosquitto install")).toThrow(OperationInProgressError);
    expect(lock.holder).toBe("Sowel update");
    release();
    const second = lock.acquire("Mosquitto install");
    release(); // a late second release must not free someone else's lock
    expect(lock.holder).toBe("Mosquitto install");
    second();
    expect(lock.holder).toBeNull();
  });

  it("keeps a self-update out while a service operation runs, and the reverse", async () => {
    const docker = host({});
    const backup = {
      exportToFile: vi.fn(async () => ({ path: "", size: 1 })),
      rotateLocalBackups: vi.fn(() => ({ deleted: [] })),
    } as unknown as BackupManager;
    const manager = new UpdateManager(new EventBus(logger), backup, logger, docker);
    vi.spyOn(manager, "isDockerAvailable").mockReturnValue(true);
    vi.spyOn(manager, "getComposeContext").mockReturnValue({
      workingDir: "/opt/sowel",
      projectName: "sowel",
      serviceName: "sowel",
    });
    const spawn = vi.spyOn(manager as any, "spawnHelper").mockRejectedValue(new Error("no pull"));

    const release = docker.lock.acquire("Mosquitto install");
    await expect(manager.update("9.9.9")).rejects.toThrow(/Mosquitto install/);
    expect(backup.exportToFile).not.toHaveBeenCalled();
    expect(manager.isUpdating()).toBe(false);
    release();

    await expect(manager.update("9.9.9")).rejects.toThrow(/no pull/);
    expect(docker.lock.holder).toBeNull(); // given back by a failure

    spawn.mockResolvedValue(undefined);
    await manager.update("9.9.9");
    expect(docker.lock.holder).toBe("Sowel update");
  });
});

describe("DockerHost.self", () => {
  it("reads the networks, the ports once each and the compose project", async () => {
    const container = {
      inspect: async () => ({
        Id: `${hostname()}abc`,
        Config: {
          Labels: {
            "com.docker.compose.project.working_dir": "/opt/sowel",
            "com.docker.compose.project": "sowel",
            "com.docker.compose.service": "sowel",
          },
        },
        HostConfig: { NetworkMode: "sowel_default" },
        NetworkSettings: {
          Networks: { sowel_default: {} },
          Ports: {
            "3000/tcp": [
              { HostIp: "0.0.0.0", HostPort: "3000" },
              { HostIp: "::", HostPort: "3000" },
            ],
            "9/udp": null,
          },
        },
      }),
    };
    const self = await host({
      listContainers: async () => [{ Id: "other" }, { Id: `${hostname()}abc` }],
      getContainer: () => container,
    }).self();
    expect(self).toMatchObject({
      compose: { projectName: "sowel" },
      networks: ["sowel_default"],
      publishedPorts: [
        { container: 3000, protocol: "tcp", host: 3000, hostIp: "0.0.0.0" },
        { container: 3000, protocol: "tcp", host: 3000, hostIp: "::" },
      ],
    });
  });

  it("is null outside a container", async () => {
    expect(await host({ listContainers: async () => [{ Id: "zzz" }] }).self()).toBeNull();
  });
});

// #1703: Sowel ends its own process to restart, so it has to know it comes back.
describe("DockerHost.restartsOnExit", () => {
  const withPolicy = (Name?: string) => {
    const docker = host({
      listContainers: async () => [{ Id: `${hostname()}abc` }],
      getContainer: () => ({ inspect: async () => ({ HostConfig: { RestartPolicy: { Name } } }) }),
    });
    vi.spyOn(docker, "isAvailable").mockReturnValue(true);
    return docker;
  };

  it("is true only for a policy that restarts a clean exit", async () => {
    expect(await withPolicy("unless-stopped").restartsOnExit()).toBe(true);
    expect(await withPolicy("always").restartsOnExit()).toBe(true);
    expect(await withPolicy("on-failure").restartsOnExit()).toBe(false);
    expect(await withPolicy("no").restartsOnExit()).toBe(false);
    expect(await withPolicy(undefined).restartsOnExit()).toBe(false);
  });

  it("is false when nothing can tell: no socket, no container, no answer", async () => {
    const noSocket = withPolicy("always");
    vi.spyOn(noSocket, "isAvailable").mockReturnValue(false);
    expect(await noSocket.restartsOnExit()).toBe(false);

    const notInDocker = host({ listContainers: async () => [{ Id: "zzz" }] });
    vi.spyOn(notInDocker, "isAvailable").mockReturnValue(true);
    expect(await notInDocker.restartsOnExit()).toBe(false);

    const broken = host({ listContainers: () => Promise.reject(new Error("EACCES")) });
    vi.spyOn(broken, "isAvailable").mockReturnValue(true);
    expect(await broken.restartsOnExit()).toBe(false);
  });
});

describe("DockerHost: what is already done is not an error", () => {
  const container = {
    start: vi.fn(async () => Promise.reject(status(304))),
    stop: vi.fn(async () => Promise.reject(status(304))),
    remove: vi.fn(async () => Promise.reject(status(404))),
    inspect: vi.fn(async () => Promise.reject(status(404))),
  };
  const docker = host({ getContainer: () => container });

  it("start, stop, remove and inspect", async () => {
    await docker.start("x");
    await docker.stop("x");
    await docker.remove("x");
    expect(await docker.inspect("x")).toBeNull();
  });

  it("still reports a real failure", async () => {
    container.start.mockRejectedValueOnce(status(500));
    await expect(docker.start("x")).rejects.toThrow("500");
    container.inspect.mockRejectedValueOnce(status(500));
    await expect(docker.inspect("x")).rejects.toThrow("500");
  });
});

describe("DockerHost.pull", () => {
  it("ends a download that has stopped moving, not one that goes on (spec 243)", async () => {
    vi.useFakeTimers();
    try {
      const destroy = vi.fn();
      let tell: (event: object) => void = () => {};
      const docker = host({
        pull: (_: string, done: (err: null, stream: object) => void) => done(null, { destroy }),
        modem: {
          followProgress: (_s: object, _end: unknown, event: typeof tell) => (tell = event),
        },
      });
      let error: Error | null = null;
      void docker.pull("x").catch((err: Error) => (error = err));
      for (let i = 0; i < 3; i++) {
        await vi.advanceTimersByTimeAsync(4 * 60_000);
        tell({ status: "Extracting" });
      }
      expect(error).toBeNull();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(error).toMatchObject({ message: expect.stringMatching(/stopped moving/) });
      expect(destroy).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("DockerHost files", () => {
  it("reads back what it wrote, with its owner", async () => {
    let tar: Buffer = Buffer.alloc(0);
    const docker = host({
      getContainer: () => ({
        putArchive: async (body: Buffer) => {
          tar = body;
        },
        getArchive: async () => {
          const stream = new PassThrough();
          stream.end(tar);
          return stream;
        },
      }),
    });
    await docker.putFiles("x", [{ path: "/etc/a.conf", content: "é=1\n", uid: 1883, gid: 1883 }]);
    expect(tar.toString("latin1")).toContain("etc/a.conf");
    expect(parseInt(tar.toString("latin1", 108, 116), 8)).toBe(1883); // uid field
    expect((await docker.readFile("x", "/etc/a.conf"))?.toString("utf-8")).toBe("é=1\n");
  });
});

describe("DockerHost.watchEvents", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("joins lines cut in two, and opens the stream again when it drops", async () => {
    const streams: PassThrough[] = [];
    const getEvents = vi.fn(async () => {
      const stream = new PassThrough();
      streams.push(stream);
      return stream;
    });
    const actions: string[] = [];
    // Throwing on purpose: it must not leak a second stream.
    const onReconnect = vi.fn(() => {
      throw new Error("database busy");
    });
    const stop = host({ getEvents }).watchEvents(
      { "org.sowel.managed": "true" },
      (e) => actions.push(e.action),
      onReconnect,
    );
    await vi.advanceTimersByTimeAsync(0);

    const line = `${JSON.stringify({ Action: "die", Actor: { ID: "c1", Attributes: {} } })}\n`;
    streams[0].write(line.slice(0, 10));
    streams[0].write(`${line.slice(10)}not json\n`);
    await vi.advanceTimersByTimeAsync(0);
    expect(actions).toEqual(["die"]);

    streams[0].destroy(new Error("daemon restarted"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(getEvents).toHaveBeenCalledTimes(2);
    expect(onReconnect).toHaveBeenCalledTimes(1);

    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getEvents).toHaveBeenCalledTimes(2);
  });
});

describe("DockerHost.start", () => {
  const container = (Paused: boolean) => ({
    start: vi.fn().mockRejectedValue(status(409)),
    unpause: vi.fn(async () => {}),
    restart: vi.fn(async () => {}),
    inspect: async () => ({ State: { Paused } }),
  });

  it("wakes a paused container, which Docker refuses to start", async () => {
    const paused = container(true);
    await host({ getContainer: () => paused }).start("sowel-mosquitto");
    expect(paused.unpause).toHaveBeenCalled();
    // Its health was last read while it was frozen.
    expect(paused.restart).toHaveBeenCalled();
  });

  it("tells any other refusal", async () => {
    const other = container(false);
    await expect(host({ getContainer: () => other }).start("x")).rejects.toThrow("409");
    expect(other.unpause).not.toHaveBeenCalled();
  });
});
