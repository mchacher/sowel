import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { pack, extract } from "tar-stream";
import type Dockerode from "dockerode";
import type { Logger } from "../core/logger.js";
import { OperationLock } from "./operation-lock.js";

export const DOCKER_SOCKET_PATH = "/var/run/docker.sock";
const COMPOSE_LABEL_WORKING_DIR = "com.docker.compose.project.working_dir";
const COMPOSE_LABEL_PROJECT = "com.docker.compose.project";
const COMPOSE_LABEL_SERVICE = "com.docker.compose.service";

/** How many trailing log lines to quote back in a failure message. */
const LOG_TAIL_LINES = 5;
/** Cap on the quoted tail, so a runaway container cannot flood the event bus. */
const LOG_TAIL_MAX_CHARS = 400;
/**
 * Bound on the log read that explains a failure.
 *
 * A hung container is often a hung daemon, and the same daemon serves the logs
 * endpoint. Waiting on it forever would pin whatever the caller is about to
 * release (#884). Report without the tail rather than not at all.
 */
const LOG_READ_TIMEOUT_MS = 10_000;
/** Without a word from Docker for this long, a download is over. */
const PULL_STALL_MS = 5 * 60_000;
const EVENTS_RETRY_MIN_MS = 1_000;
const EVENTS_RETRY_MAX_MS = 30_000;

export interface ComposeContext {
  workingDir: string; // host path of the compose project
  projectName: string;
  serviceName: string;
}

export interface PublishedPort {
  container: number;
  protocol: "tcp" | "udp";
  host: number;
  /** The address it is bound to on the host, when Docker says (spec 240). */
  hostIp?: string;
}

/** What Sowel knows of its own container. */
export interface DockerSelf {
  id: string;
  /** Container name: other containers on a shared network reach Sowel by it. */
  name: string;
  compose: ComposeContext | null;
  networkMode: string;
  /** Names of the networks the container is on. */
  networks: string[];
  /** Address of the host on those networks, to probe its ports. */
  gateway: string | null;
  publishedPorts: PublishedPort[];
}

export interface DockerEngineInfo {
  osType: string;
  /** "amd64", "arm64", … (Docker's own spelling differs, normalised here). */
  arch: string;
  /** Docker Desktop: the host network is the VM's, not the machine's. */
  desktop: boolean;
}

export interface ContainerFile {
  path: string;
  content: string | Buffer;
  mode?: number;
  uid?: number;
  gid?: number;
}

export interface DockerContainerEvent {
  /** "start", "die", "destroy", "health_status: healthy", … */
  action: string;
  containerId: string;
  /** The container's labels, as Docker repeats them on each event. */
  attributes: Record<string, string>;
}

/**
 * Turn the raw body of a non-TTY `docker logs` call into plain text.
 *
 * The daemon multiplexes stdout and stderr into frames: one stream byte, three
 * zero bytes, then a big-endian payload length, then the payload. A container
 * created with a TTY sends unframed bytes instead, and a `tail` request can cut
 * the first frame in half, so anything that does not look like a header is
 * handed back verbatim rather than dropped — this runs while reporting a
 * failure, and losing the reason would defeat the point.
 */
export function demuxDockerLogs(buf: Buffer): string {
  const chunks: string[] = [];
  let offset = 0;

  while (offset + 8 <= buf.length) {
    const framed =
      buf[offset] <= 2 && buf[offset + 1] === 0 && buf[offset + 2] === 0 && buf[offset + 3] === 0;
    if (!framed) return buf.toString("utf-8");

    const length = buf.readUInt32BE(offset + 4);
    const start = offset + 8;
    const end = Math.min(start + length, buf.length);
    chunks.push(buf.toString("utf-8", start, end));
    if (end < start + length) break; // truncated frame — keep what arrived
    offset = end;
  }

  if (chunks.length === 0) return buf.toString("utf-8");
  return chunks.join("");
}

/** Compose labels of a container, or null when it is not a compose one. */
export function composeContextFromLabels(
  labels: Record<string, string> | undefined | null,
): ComposeContext | null {
  const workingDir = labels?.[COMPOSE_LABEL_WORKING_DIR];
  const projectName = labels?.[COMPOSE_LABEL_PROJECT];
  const serviceName = labels?.[COMPOSE_LABEL_SERVICE];
  if (!workingDir || !projectName || !serviceName) return null;
  return { workingDir, projectName, serviceName };
}

function normaliseArch(arch: string): string {
  if (arch === "x86_64") return "amd64";
  if (arch === "aarch64") return "arm64";
  return arch;
}

function isNotFound(err: unknown): boolean {
  return (err as { statusCode?: number } | null)?.statusCode === 404;
}

/** Docker answers 304 to a start of a running container, a stop of a stopped one. */
function isNotModified(err: unknown): boolean {
  return (err as { statusCode?: number } | null)?.statusCode === 304;
}

/**
 * The one place that talks to the Docker daemon (spec 238), for self-update
 * and for managed services.
 *
 * It knows nothing of what it runs: which containers Sowel may touch, and with
 * which options, is decided by its callers.
 */
export class DockerHost {
  /** One Docker operation at a time across self-update and services. */
  readonly lock = new OperationLock();
  private logger: Logger;
  private clientPromise: Promise<Dockerode> | null = null;

  constructor(
    logger: Logger,
    private createClient: () => Promise<Dockerode> = async () => {
      const { default: Docker } = await import("dockerode");
      return new Docker({ socketPath: DOCKER_SOCKET_PATH });
    },
    private socketPath: string = DOCKER_SOCKET_PATH,
  ) {
    this.logger = logger.child({ module: "docker-host" });
  }

  isAvailable(): boolean {
    return existsSync(this.socketPath);
  }

  client(): Promise<Dockerode> {
    this.clientPromise ??= this.createClient().catch((err: unknown) => {
      this.clientPromise = null;
      throw err;
    });
    return this.clientPromise;
  }

  async engineInfo(): Promise<DockerEngineInfo> {
    const info = (await (await this.client()).info()) as {
      OSType?: string;
      Architecture?: string;
      OperatingSystem?: string;
    };
    return {
      osType: info.OSType ?? "unknown",
      arch: normaliseArch(info.Architecture ?? "unknown"),
      desktop: /docker desktop/i.test(info.OperatingSystem ?? ""),
    };
  }

  // ── Sowel's own container ─────────────────────────────────

  /**
   * Find the current container (Sowel itself) by hostname.
   * Docker sets the container hostname to the container ID prefix by default.
   */
  async findSelfContainer(): Promise<Dockerode.Container | null> {
    const docker = await this.client();
    const currentHostname = hostname();
    const containers = await docker.listContainers({ all: true });
    const info = containers.find((c) => c.Id.startsWith(currentHostname));
    return info ? docker.getContainer(info.Id) : null;
  }

  /**
   * Whether Docker starts Sowel again once its process has ended. False
   * without the socket: nothing tells, so it is not taken for granted.
   */
  async restartsOnExit(): Promise<boolean> {
    if (!this.isAvailable()) return false;
    try {
      const data = await (await this.findSelfContainer())?.inspect();
      // "on-failure" is no help: Sowel ends with code 0.
      return ["always", "unless-stopped"].includes(data?.HostConfig?.RestartPolicy?.Name ?? "");
    } catch (err) {
      this.logger.warn({ err }, "Could not read the restart policy of Sowel's container");
      return false;
    }
  }

  /** Networks, ports and compose project of Sowel's own container. */
  async self(): Promise<DockerSelf | null> {
    const container = await this.findSelfContainer();
    if (!container) return null;
    const data = await container.inspect();

    const publishedPorts: PublishedPort[] = [];
    for (const [key, bindings] of Object.entries(data.NetworkSettings?.Ports ?? {})) {
      const [port, protocol] = key.split("/");
      for (const binding of (bindings ?? []) as Array<{ HostPort?: string; HostIp?: string }>) {
        const host = Number(binding.HostPort);
        const known = publishedPorts.some(
          (p) =>
            p.host === host &&
            p.container === Number(port) &&
            p.protocol === protocol &&
            p.hostIp === (binding.HostIp || undefined),
        );
        // Docker lists the IPv4 and the IPv6 binding of one port separately.
        if (!host || known) continue;
        publishedPorts.push({
          container: Number(port),
          protocol: protocol === "udp" ? "udp" : "tcp",
          host,
          hostIp: binding.HostIp || undefined,
        });
      }
    }

    return {
      id: data.Id,
      name: (data.Name ?? "").replace(/^\//, ""),
      compose: composeContextFromLabels(data.Config?.Labels),
      networkMode: data.HostConfig?.NetworkMode ?? "default",
      networks: Object.keys(data.NetworkSettings?.Networks ?? {}),
      gateway:
        Object.values(data.NetworkSettings?.Networks ?? {})
          .map((network) => network?.Gateway)
          .find(Boolean) ?? null,
      publishedPorts,
    };
  }

  // ── Images ────────────────────────────────────────────────

  /** Pull `ref` (a `name:tag` or a `name@sha256:…`) and wait for the end. */
  async pull(ref: string, onProgress?: (percent: number) => void): Promise<void> {
    const docker = await this.client();
    const layers = new Map<string, { current: number; total: number }>();
    let last = -1;

    // A download that stops moving holds the Docker lock, and every other
    // operation with it: it ends as a failure, which one can try again.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>((resolvePromise, rejectPromise) => {
      let source: (NodeJS.ReadableStream & { destroy?: () => void }) | undefined;
      const moving = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          rejectPromise(new Error("the download has stopped moving"));
          source?.destroy?.();
        }, PULL_STALL_MS);
      };
      moving();
      docker.pull(ref, (err: Error | null, stream: NodeJS.ReadableStream) => {
        if (err) return rejectPromise(err);
        source = stream;
        docker.modem.followProgress(
          stream,
          (progressErr: Error | null) => {
            if (progressErr) return rejectPromise(progressErr);
            resolvePromise();
          },
          (event: {
            id?: string;
            status?: string;
            progressDetail?: { current?: number; total?: number };
          }) => {
            moving();
            if (!onProgress || !event.id || event.status !== "Downloading") return;
            const { current, total } = event.progressDetail ?? {};
            if (!total) return;
            layers.set(event.id, { current: current ?? 0, total });
            let sum = 0;
            let of = 0;
            for (const layer of layers.values()) {
              sum += layer.current;
              of += layer.total;
            }
            const percent = Math.floor((sum / of) * 100);
            // Layers announce their size one by one, which would move the
            // figure backwards: only report progress.
            if (percent > last) {
              last = percent;
              onProgress(percent);
            }
          },
        );
      });
    }).finally(() => clearTimeout(timer));
  }

  async hasImage(ref: string): Promise<boolean> {
    try {
      await (await this.client()).getImage(ref).inspect();
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }

  async removeImage(ref: string): Promise<void> {
    try {
      await (await this.client()).getImage(ref).remove();
    } catch (err) {
      // Still used by another container, or already gone: neither is a failure.
      this.logger.debug({ err, ref }, "Image not removed");
    }
  }

  // ── Volumes and networks ──────────────────────────────────

  async inspectVolume(name: string): Promise<{ labels: Record<string, string> } | null> {
    try {
      const data = await (await this.client()).getVolume(name).inspect();
      return { labels: (data.Labels ?? {}) as Record<string, string> };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async listVolumes(
    labels: Record<string, string>,
  ): Promise<Array<{ name: string; labels: Record<string, string>; createdAt?: string }>> {
    const filters = { label: Object.entries(labels).map(([key, value]) => `${key}=${value}`) };
    const { Volumes } = await (await this.client()).listVolumes({ filters });
    return (Volumes ?? []).map((v) => {
      // Docker gives it, its types do not tell.
      const { CreatedAt } = v as { CreatedAt?: string };
      return {
        name: v.Name,
        labels: v.Labels ?? {},
        ...(CreatedAt ? { createdAt: CreatedAt } : {}),
      };
    });
  }

  async createVolume(name: string, labels: Record<string, string>): Promise<void> {
    await (await this.client()).createVolume({ Name: name, Labels: labels });
  }

  async removeVolume(name: string): Promise<void> {
    try {
      await (await this.client()).getVolume(name).remove();
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }

  /** Create the network when missing. An existing one is used as it is. */
  async ensureNetwork(name: string, labels: Record<string, string>): Promise<void> {
    const docker = await this.client();
    try {
      await docker.getNetwork(name).inspect();
    } catch (err) {
      if (!isNotFound(err)) throw err;
      await docker.createNetwork({ Name: name, Driver: "bridge", Labels: labels });
    }
  }

  /** Attach a container to a network. Already attached is not an error. */
  async connectNetwork(network: string, containerId: string): Promise<void> {
    const net = (await this.client()).getNetwork(network);
    const data = (await net.inspect()) as { Containers?: Record<string, unknown> };
    if (data.Containers && containerId in data.Containers) return;
    await net.connect({ Container: containerId });
  }

  // ── Containers ────────────────────────────────────────────

  async createContainer(options: Dockerode.ContainerCreateOptions): Promise<string> {
    return (await (await this.client()).createContainer(options)).id;
  }

  async inspect(container: string): Promise<Dockerode.ContainerInspectInfo | null> {
    try {
      return await (await this.client()).getContainer(container).inspect();
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  /** Containers carrying every given label, stopped ones included. */
  async listByLabels(labels: Record<string, string>): Promise<Dockerode.ContainerInfo[]> {
    return (await this.client()).listContainers({
      all: true,
      filters: { label: Object.entries(labels).map(([k, v]) => `${k}=${v}`) },
    });
  }

  async start(container: string): Promise<void> {
    const found = (await this.client()).getContainer(container);
    try {
      await found.start();
    } catch (err) {
      if (isNotModified(err)) return;
      // Docker refuses to start one that was paused, by hand or by another tool.
      if (!(await this.inspect(container))?.State.Paused) throw err;
      await found.unpause();
      // Its last health check failed while it was frozen, and the next one may
      // be far: started again, it is checked at once.
      await found.restart({ t: 20 });
    }
  }

  async stop(container: string, timeoutS = 20): Promise<void> {
    try {
      await (await this.client()).getContainer(container).stop({ t: timeoutS });
    } catch (err) {
      if (!isNotModified(err)) throw err;
    }
  }

  async restart(container: string, timeoutS = 20): Promise<void> {
    await (await this.client()).getContainer(container).restart({ t: timeoutS });
  }

  /**
   * Remove a container. Already gone is not an error.
   *
   * `v` removes only the anonymous volumes an image declares for itself
   * (Mosquitto's log directory), which nothing would ever reuse. Named volumes,
   * the ones that carry the data, are never removed by it.
   */
  async remove(container: string): Promise<void> {
    try {
      await (await this.client()).getContainer(container).remove({ force: true, v: true });
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }

  /**
   * Run a short-lived container to its end and give back what it printed.
   * No network, no privilege, no Docker socket: `binds` is all it sees.
   */
  async runOnce(args: {
    image: string;
    cmd: string[];
    binds: string[];
    labels: Record<string, string>;
    timeoutMs: number;
  }): Promise<string> {
    const docker = await this.client();
    if (!(await this.hasImage(args.image))) await this.pull(args.image);
    const container = await docker.createContainer({
      Image: args.image,
      Cmd: args.cmd,
      Labels: args.labels,
      HostConfig: {
        Binds: args.binds,
        NetworkMode: "none",
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges"],
      },
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await container.start();
      const result = (await Promise.race([
        container.wait(),
        new Promise<never>((_, rejectWait) => {
          timer = setTimeout(
            () => rejectWait(new Error("the helper container did not finish")),
            args.timeoutMs,
          );
        }),
      ])) as { StatusCode?: number };
      const raw = await container.logs({ stdout: true, stderr: true });
      const output = demuxDockerLogs(Buffer.from(raw as unknown as Buffer));
      if (result.StatusCode !== 0) {
        throw new Error(`the helper container failed: ${output.trim().slice(0, 200)}`);
      }
      return output;
    } finally {
      clearTimeout(timer);
      await this.remove(container.id).catch((err: unknown) => {
        this.logger.warn({ err }, "Helper container not removed");
      });
    }
  }

  // ── Files ─────────────────────────────────────────────────

  /** Write files into a container, created or running. Paths are absolute. */
  async putFiles(container: string, files: ContainerFile[]): Promise<void> {
    if (files.length === 0) return;
    const tar = pack();
    for (const file of files) {
      tar.entry(
        {
          name: file.path.replace(/^\/+/, ""),
          mode: file.mode ?? 0o600,
          uid: file.uid ?? 0,
          gid: file.gid ?? 0,
        },
        file.content,
      );
    }
    tar.finalize();
    const chunks: Buffer[] = [];
    for await (const chunk of tar) chunks.push(chunk as Buffer);
    await this.putArchive(container, "/", Buffer.concat(chunks));
  }

  async putArchive(
    container: string,
    path: string,
    tar: Buffer | NodeJS.ReadableStream,
  ): Promise<void> {
    await (await this.client()).getContainer(container).putArchive(tar, { path });
  }

  /** A file or directory of a container as a tar stream. */
  async getArchive(container: string, path: string): Promise<NodeJS.ReadableStream> {
    return (await this.client()).getContainer(container).getArchive({ path });
  }

  /** One file's content, or null when it is not there. */
  async readFile(container: string, path: string): Promise<Buffer | null> {
    let stream: NodeJS.ReadableStream;
    try {
      stream = await this.getArchive(container, path);
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
    const tar = extract();
    stream.on("error", (err) => tar.destroy(err as Error));
    stream.pipe(tar);
    for await (const entry of tar) {
      const chunks: Buffer[] = [];
      for await (const chunk of entry) chunks.push(chunk as Buffer);
      if (entry.header.type === "file") return Buffer.concat(chunks);
    }
    return null;
  }

  // ── Logs and events ───────────────────────────────────────

  /** Each line after its time. `since`: that time, to read on from there. */
  async logs(container: string, tail: number | "all", since?: string): Promise<string> {
    const raw = await (await this.client()).getContainer(container).logs({
      stdout: true,
      stderr: true,
      timestamps: true,
      ...(tail === "all" ? {} : { tail }),
      // Whole seconds: the caller drops the lines it already has.
      ...(since ? { since: Math.floor(Date.parse(since) / 1000) } : {}),
    });
    return demuxDockerLogs(Buffer.from(raw as unknown as Buffer));
  }

  /**
   * Last few lines a container printed, on one line, for a failure message.
   * Best effort: an unreadable log — or one the daemon never hands over — must
   * not mask the failure it was meant to explain.
   */
  async logTail(
    container: Pick<Dockerode.Container, "logs">,
    /** Texts that must not leave the log, such as passwords. */
    hidden: string[] = [],
  ): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const raw = (await Promise.race([
        container.logs({ stdout: true, stderr: true, tail: 20 }),
        new Promise<never>((_, rejectRead) => {
          timer = setTimeout(
            () => rejectRead(new Error("timed out reading container logs")),
            LOG_READ_TIMEOUT_MS,
          );
        }),
      ])) as unknown as Buffer;

      // Before the cut below, which could leave the start of one.
      const text = hidden.reduce(
        (log, secret) => log.replaceAll(secret, "***"),
        demuxDockerLogs(Buffer.from(raw)),
      );
      return text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-LOG_TAIL_LINES)
        .join(" / ")
        .slice(0, LOG_TAIL_MAX_CHARS);
    } catch {
      return "";
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Follow the events of the containers carrying these labels.
   *
   * The stream ends whenever the daemon restarts, so it is opened again with a
   * growing delay. `onReconnect` lets the caller look at what it missed.
   * Returns the function that stops it.
   */
  watchEvents(
    labels: Record<string, string>,
    onEvent: (event: DockerContainerEvent) => void,
    onReconnect: () => void,
  ): () => void {
    let stopped = false;
    let delay = EVENTS_RETRY_MIN_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: (NodeJS.ReadableStream & { destroy?: () => void }) | undefined;

    const handleLine = (line: string): void => {
      if (!line.trim()) return;
      try {
        const raw = JSON.parse(line) as {
          Action?: string;
          Actor?: { ID?: string; Attributes?: Record<string, string> };
        };
        if (!raw.Action || !raw.Actor?.ID) return;
        onEvent({
          action: raw.Action,
          containerId: raw.Actor.ID,
          attributes: raw.Actor.Attributes ?? {},
        });
      } catch (err) {
        this.logger.warn({ err }, "Docker event not handled");
      }
    };

    const retry = (): void => {
      if (stopped || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        void open(true);
      }, delay);
      timer.unref();
      delay = Math.min(delay * 2, EVENTS_RETRY_MAX_MS);
    };

    const open = async (again: boolean): Promise<void> => {
      try {
        const stream = await (
          await this.client()
        ).getEvents({
          filters: {
            type: ["container"],
            label: Object.entries(labels).map(([k, v]) => `${k}=${v}`),
          },
        });
        if (stopped) {
          (stream as { destroy?: () => void }).destroy?.();
          return;
        }
        current = stream;
        delay = EVENTS_RETRY_MIN_MS;
        let pending = "";
        stream.on("data", (chunk: Buffer) => {
          const lines = (pending + chunk.toString("utf-8")).split("\n");
          pending = lines.pop() ?? "";
          lines.forEach(handleLine);
        });
        stream.on("error", (err) => {
          this.logger.debug({ err }, "Docker event stream failed");
          retry();
        });
        stream.on("end", retry);
        stream.on("close", retry);
      } catch (err) {
        this.logger.debug({ err }, "Docker event stream not opened");
        retry();
        return;
      }
      if (!again) return;
      // Outside the try above: a caller that throws must not make a second
      // stream open beside the one that just did.
      try {
        onReconnect();
      } catch (err) {
        this.logger.warn({ err }, "Docker events: catching up failed");
      }
    };

    void open(false);
    return () => {
      stopped = true;
      clearTimeout(timer);
      current?.destroy?.();
    };
  }
}
