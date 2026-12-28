/* eslint-disable @typescript-eslint/no-explicit-any */
import { buffer } from "node:stream/consumers";
import { extract, pack } from "tar-stream";
import type { ContainerFile, DockerSelf } from "../services/docker-host.js";
import { OperationLock } from "../services/operation-lock.js";

export const DONGLE = "/dev/serial/by-id/usb-1a86_USB_Serial-if00-port0";

export interface FakeContainer {
  id: string;
  options: any;
  files: Map<string, string>;
  status: string;
  error: string;
  health: string;
  restarts: number;
}

/** Docker, as far as the manager sees it. */
export class FakeDocker {
  lock = new OperationLock();
  containers = new Map<string, FakeContainer>();
  volumes = new Map<string, Record<string, string>>();
  /** When a volume was made, for those a test dates. */
  volumeDates = new Map<string, string>();
  networks: string[] = [];
  pulled: string[] = [];
  calls: string[] = [];
  plugged = [DONGLE];
  self_: DockerSelf | null = {
    id: "sowel-c",
    name: "sowel",
    compose: { projectName: "sowel", serviceName: "sowel", workingDir: "/opt/sowel" },
    networkMode: "sowel_default",
    networks: ["sowel_default"],
    gateway: null,
    publishedPorts: [{ container: 3000, protocol: "tcp", host: 3000 }],
  };
  failPull = false;
  /** Called at each start: decides how the container turns out. */
  onStart: (c: FakeContainer) => void = (c) => {
    c.status = "running";
    c.health = "healthy";
  };
  emit: (action: string, instanceId: string) => void = () => {};
  private n = 0;

  isAvailable = () => true;
  engineInfo = async () => ({ osType: "linux", arch: "amd64", desktop: false });
  self = async () => this.self_;
  client = async () => ({ getContainer: () => ({}) });
  hasImage = async (ref: string) => this.pulled.includes(ref);
  pull = async (ref: string, progress?: (p: number) => void) => {
    if (this.failPull) throw new Error("no Internet");
    progress?.(50);
    this.pulled.push(ref);
  };
  ensureNetwork = async (name: string) => void this.networks.push(name);
  connectNetwork = async (name: string, id: string) =>
    void this.calls.push(`connect ${id} ${name}`);
  inspectVolume = async (name: string) =>
    this.volumes.has(name) ? { labels: this.volumes.get(name)! } : null;
  listVolumes = async (labels: Record<string, string>) =>
    [...this.volumes]
      .map(([name, own]) => ({ name, labels: own, createdAt: this.volumeDates.get(name) }))
      .filter((v) => Object.entries(labels).every(([k, x]) => v.labels[k] === x));
  createVolume = async (name: string, labels: Record<string, string>) =>
    void this.volumes.set(name, labels);
  removeVolume = async (name: string) => {
    this.volumes.delete(name);
    this.content.delete(name.replace(/-data$/, ""));
  };
  createContainer = async (options: any) => {
    if (this.containers.has(options.name)) throw new Error("name in use");
    const id = `c${++this.n}`;
    this.containers.set(options.name, {
      id,
      options,
      files: new Map(),
      status: "created",
      error: "",
      health: "",
      restarts: 0,
    });
    return id;
  };
  private find(ref: string) {
    for (const [name, c] of this.containers) if (name === ref || c.id === ref) return { name, c };
    return null;
  }
  inspect = async (ref: string) => {
    const found = this.find(ref);
    if (!found) return null;
    const { c } = found;
    return {
      Id: c.id,
      RestartCount: c.restarts,
      Config: { Labels: c.options.Labels, Image: c.options.Image },
      HostConfig: c.options.HostConfig,
      NetworkSettings: { Ports: this.portsOf(c) },
      State: {
        Status: c.status,
        Running: c.status === "running",
        Error: c.error,
        ExitCode: 0,
        ...(c.health ? { Health: { Status: c.health } } : {}),
      },
    };
  };
  /** Something else listens on the ports: Docker refuses the start, and never
   *  opens them again for that container. */
  portsTaken = false;
  private closed = new Set<string>();
  private portsOf = (c: FakeContainer) =>
    Object.fromEntries(
      Object.entries(c.options.HostConfig?.PortBindings ?? {}).map(([port, want]) => [
        port,
        this.closed.has(c.id) ? [] : want,
      ]),
    );
  start = async (ref: string) => {
    const { c, name } = this.find(ref)!;
    this.calls.push(`start ${name}`);
    if (this.portsTaken) {
      this.closed.add(c.id);
      c.error =
        "failed to bind host port for 0.0.0.0:1883:172.18.0.2:1883/tcp: address already in use";
      throw new Error(c.error);
    }
    const missing = (c.options.HostConfig.Devices ?? []).some(
      (d: any) => !this.plugged.includes(d.PathOnHost),
    );
    if (missing) {
      c.error = "error gathering device information while adding custom device";
      throw new Error(c.error);
    }
    c.error = "";
    this.onStart(c);
  };
  stop = async (ref: string) => {
    this.calls.push(`stop ${this.find(ref)!.name}`);
    this.find(ref)!.c.status = "exited";
  };
  remove = async (ref: string) => {
    const found = this.find(ref);
    if (found) {
      this.calls.push(`remove ${found.name}`);
      this.containers.delete(found.name);
    }
  };
  putFiles = async (ref: string, files: ContainerFile[]) => {
    for (const f of files) this.find(ref)!.c.files.set(f.path, String(f.content));
  };
  /** What is in each data volume: file name → content. */
  content = new Map<string, Record<string, string>>();
  removedImages: string[] = [];
  /** A backup reads a running service; an update must have stopped it. */
  readRunning = false;
  removeImage = async (ref: string) => void this.removedImages.push(ref);
  getArchive = async (ref: string) => {
    const { name, c } = this.find(ref)!;
    if (c.status === "running" && !this.readRunning)
      throw new Error("data read while it is written");
    const tar = pack();
    for (const [file, text] of Object.entries(this.content.get(name) ?? {})) {
      tar.entry({ name: `data/${file}` }, text);
    }
    tar.finalize();
    return tar;
  };
  putArchive: (ref: string, path: string, source: NodeJS.ReadableStream) => Promise<void> = async (
    ref: string,
    _path: string,
    source: NodeJS.ReadableStream,
  ) => {
    const files = { ...this.content.get(this.find(ref)!.name) };
    const tar = extract();
    source.pipe(tar);
    for await (const entry of tar) {
      files[entry.header.name.replace("data/", "")] = (await buffer(entry)).toString();
    }
    this.content.set(this.find(ref)!.name, files);
  };
  readFile = async () => null;
  logs = async () => "the log";
  logTail = async () => "last words";
  runOnce = async () => this.plugged.map((p) => `${p.split("/").pop()}|`).join("\n");
  watchEvents = (_: unknown, onEvent: (e: any) => void) => {
    this.emit = (action, id) =>
      onEvent({ action, containerId: "", attributes: { "org.sowel.instance": id } });
    return () => {};
  };
}
