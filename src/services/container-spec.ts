import type Dockerode from "dockerode";
import type { ServiceInputValue, ServiceInstance, ServiceManifest } from "../shared/types.js";
import { ALLOWED_CAPABILITIES, validateManifest } from "./manifest.js";
import { fillEnv, fillTemplate, type TemplateValues } from "./templates.js";
import type { ContainerFile } from "./docker-host.js";
import { serviceSecrets } from "./secrets.js";
import { ServiceError } from "./service-error.js";

export const LABEL_MANAGED = "org.sowel.managed";
export const LABEL_SOWEL_ID = "org.sowel.id";
export const LABEL_SERVICE = "org.sowel.service";
export const LABEL_INSTANCE = "org.sowel.instance";

/** The only host path a container may get: a serial device, by its stable name. */
const SERIAL_DEVICE = /^\/dev\/serial\/by-id\/[A-Za-z0-9][A-Za-z0-9._:+-]*$/;
const NETWORK_COORDINATOR = /^tcp:\/\/[A-Za-z0-9.-]+:\d{1,5}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;
const MAX_INPUT_LENGTH = 255;
const SECOND_NS = 1_000_000_000;

export const isSerialDevicePath = (value: unknown): value is string =>
  typeof value === "string" && SERIAL_DEVICE.test(value);

/** Where the containers of the services live, relative to Sowel. */
export interface ServicePlacement {
  /** Docker network of the `sowel`-network services. */
  network: string;
  /**
   * Sowel is not on that network (it runs on the host's, or outside Docker):
   * the ports are bound on 127.0.0.1 so it can still reach them.
   */
  loopbackPorts: boolean;
}

/**
 * Check the admin's inputs against the manifest and complete them with the
 * defaults. An unknown key is refused: it would be a typo or an attempt.
 */
export function resolveInputs(
  manifest: Pick<ServiceManifest, "inputs">,
  given: Record<string, unknown>,
): Record<string, ServiceInputValue> {
  const refuse = (key: string, why: string): never => {
    throw new ServiceError(400, "invalid_input", `${key}: ${why}`);
  };
  for (const key of Object.keys(given)) {
    if (!manifest.inputs.some((input) => input.key === key)) refuse(key, "unknown input");
  }

  const resolved: Record<string, ServiceInputValue> = {};
  for (const input of manifest.inputs) {
    const value = given[input.key] ?? input.default ?? (input.type === "toggle" ? false : "");
    if (input.type === "toggle") {
      if (typeof value !== "boolean") refuse(input.key, "must be true or false");
      resolved[input.key] = value as boolean;
      continue;
    }
    if (typeof value !== "string") refuse(input.key, "must be a text");
    const text = (value as string).trim();
    if (text === "") {
      if (input.required) refuse(input.key, "is required");
      resolved[input.key] = "";
      continue;
    }
    if (text.length > MAX_INPUT_LENGTH) refuse(input.key, "is too long");
    // A line break would let a value add a line to a config file.
    if (CONTROL_CHARACTER.test(text)) refuse(input.key, "has a character that is not allowed");
    if (input.type === "choice" && !input.options?.some((o) => o.value === text)) {
      refuse(input.key, "is not one of the choices");
    }
    if (input.type === "serial" && !SERIAL_DEVICE.test(text) && !NETWORK_COORDINATOR.test(text)) {
      refuse(input.key, "must be a serial device or tcp://address:port");
    }
    if (input.pattern && !new RegExp(`^(?:${input.pattern})$`).test(text)) {
      refuse(input.key, "is not valid");
    }
    resolved[input.key] = text;
  }
  return resolved;
}

/** Everything the templates of an instance may read. */
export function templateValues(
  instance: Pick<ServiceInstance, "id" | "name" | "inputs" | "secrets">,
  capabilities: Record<string, Record<string, string>>,
  address: (port: number) => string,
  manifest: ServiceManifest,
  sowelUrl?: string,
  sowelToken?: string,
): TemplateValues {
  const values: TemplateValues = { "instance.id": instance.id, "instance.name": instance.name };
  if (manifest.sowelApi && sowelUrl !== undefined) values["sowel.url"] = sowelUrl;
  if (manifest.sowelApi && sowelToken !== undefined) values["sowel.token"] = sowelToken;
  for (const { port } of manifest.ports) values[`instance.address.${port}`] = address(port);
  for (const [key, value] of Object.entries(instance.inputs)) {
    values[`inputs.${key}`] = String(value);
  }
  for (const [key, value] of Object.entries(serviceSecrets(instance.secrets))) {
    values[`secrets.${key}`] = value;
  }
  for (const need of manifest.requires) {
    for (const { key } of need.fields) {
      values[`requires.${need.capability}.${key}`] = capabilities[need.capability]?.[key] ?? "";
    }
  }
  return values;
}

/** Label of a container: the catalog entry it was made from, as JSON. */
export const LABEL_ENTRY = "org.sowel.entry";
/** Label of a container: the id of the API token it was given, not the token (spec 269). */
export const LABEL_TOKEN_ID = "org.sowel.token-id";
/** Label of a volume: the instance's name when it was made, to recognise it later. */
export const LABEL_NAME = "org.sowel.name";

export const volumeName = (containerName: string, volume: string): string =>
  `${containerName}-${volume}`;

export function instanceLabels(
  sowelId: string,
  instance: Pick<ServiceInstance, "id" | "serviceId">,
): Record<string, string> {
  return {
    [LABEL_MANAGED]: "true",
    [LABEL_SOWEL_ID]: sowelId,
    [LABEL_SERVICE]: instance.serviceId,
    [LABEL_INSTANCE]: instance.id,
  };
}

function healthTest(health: ServiceManifest["health"]): string[] {
  switch (health.type) {
    case "tcp":
      return ["CMD", "nc", "-z", "127.0.0.1", String(health.port)];
    case "http":
      return [
        "CMD",
        "wget",
        "-q",
        "-O",
        "/dev/null",
        `http://127.0.0.1:${health.port}${health.path}`,
      ];
    case "command":
      return ["CMD", ...health.command];
  }
}

/**
 * The Docker options of an instance's container. Pure, and the security
 * boundary of the feature (FR3, FR16): whatever a manifest says, nothing leaves
 * here with a host path, a privilege or a published port the admin did not ask
 * for. The manifest is checked again, since a catalog entry may have been
 * accepted by an older Sowel or restored from a backup.
 */
export function buildContainerSpec(args: {
  manifest: ServiceManifest;
  image: string;
  instance: ServiceInstance;
  sowelId: string;
  values: TemplateValues;
  placement: ServicePlacement;
}): Dockerode.ContainerCreateOptions {
  const { manifest, image, instance, sowelId, values, placement } = args;
  const errors = validateManifest(manifest);
  if (errors.length > 0) {
    throw new ServiceError(409, "manifest_refused", `Service refused: ${errors[0]}`);
  }
  if (!/@sha256:[a-f0-9]{64}$/.test(image)) {
    throw new ServiceError(409, "manifest_refused", "Service refused: image without a digest");
  }

  const onHost = manifest.network === "host";
  const exposed: Record<string, object> = {};
  const bindings: Record<string, Array<{ HostIp?: string; HostPort: string }>> = {};
  if (!onHost) {
    for (const { port, protocol, publish } of manifest.ports) {
      const key = `${port}/${protocol}`;
      exposed[key] = {};
      if (publish && instance.inputs[publish.input] === true) {
        bindings[key] = [{ HostPort: String(publish.hostPort) }];
      } else if (placement.loopbackPorts && instance.hostPorts[String(port)]) {
        bindings[key] = [
          { HostIp: "127.0.0.1", HostPort: String(instance.hostPorts[String(port)]) },
        ];
      }
    }
  }

  const devices = manifest.inputs
    .filter((input) => input.type === "serial")
    .map((input) => instance.inputs[input.key])
    .filter(isSerialDevicePath)
    .map((path) => ({ PathOnHost: path, PathInContainer: path, CgroupPermissions: "rw" }));

  return {
    name: instance.containerName,
    Image: image,
    ...(manifest.user ? { User: manifest.user } : {}),
    Env: fillEnv(manifest.env, values),
    Labels: {
      ...instanceLabels(sowelId, instance),
      [LABEL_ENTRY]: JSON.stringify(instance.entry),
    },
    ExposedPorts: exposed,
    Healthcheck: {
      Test: healthTest(manifest.health),
      Interval: 30 * SECOND_NS,
      Timeout: 5 * SECOND_NS,
      Retries: 3,
      StartPeriod: manifest.health.startTimeoutS * SECOND_NS,
      // Known to Docker 25 and later, ignored before.
      ...({ StartInterval: 2 * SECOND_NS } as object),
    },
    HostConfig: {
      NetworkMode: onHost ? "host" : placement.network,
      Mounts: manifest.volumes.map((volume) => ({
        Type: "volume" as const,
        Source: volumeName(instance.containerName, volume.name),
        Target: volume.path,
      })),
      Devices: devices,
      PortBindings: bindings,
      RestartPolicy: { Name: "unless-stopped" },
      Privileged: false,
      CapDrop: ["ALL"],
      CapAdd: (manifest.capabilities ?? []).filter((cap) =>
        (ALLOWED_CAPABILITIES as readonly string[]).includes(cap),
      ),
      SecurityOpt: ["no-new-privileges"],
      Memory: manifest.memoryMb * 1024 * 1024,
      // Without rotation, a chatty service fills the host's disk.
      LogConfig: { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } },
    },
  };
}

/** The config files of an instance, owned by the user the container runs as. */
export function buildFiles(
  manifest: ServiceManifest,
  values: TemplateValues,
): Array<ContainerFile & { mode: number; seed: boolean }> {
  const [uid, gid] = (manifest.user ?? "0:0").split(":").map(Number);
  return manifest.files
    .filter(({ when }) => !when || values[`inputs.${when.input}`] === String(when.is))
    .map((file) => ({
      path: file.path,
      content: fillTemplate(file.content, values),
      mode: 0o600,
      uid,
      gid,
      seed: file.mode === "seed",
    }));
}
