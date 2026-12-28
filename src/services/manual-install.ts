import type { ServiceCatalogEntry } from "../shared/types.js";
import {
  buildFiles,
  isSerialDevicePath,
  resolveInputs,
  templateValues,
  volumeName,
} from "./container-spec.js";
import { imageRef } from "./manifest.js";
import { generateSecrets } from "./secrets.js";
import { fillEnv, fillTemplate } from "./templates.js";

export interface ManualInstall {
  /**
   * A `docker-compose.override.yml` to save beside Sowel's own compose file:
   * compose merges the two, so Sowel reaches the service by its name.
   */
  compose: string;
  /** Config files to create beside it. */
  files: Array<{ path: string; content: string }>;
  /** Values to type in the plugin or the service that uses it. */
  provides: Array<{ capability: string; values: Record<string, string> }>;
}

/** What `{{sowel.url}}` becomes when nobody knows where Sowel answers: the admin fills it in. */
export const SOWEL_URL_TO_FILL = "<sowel-url>";

/** What `{{sowel.token}}` becomes: Sowel makes no token for what it does not run (spec 269). */
export const SOWEL_TOKEN_TO_FILL = "<assistant token: POST /api/v1/me/tokens, scope assistant>";

/** `$` starts a variable in a compose file; doubled, it is itself. */
const quote = (text: string): string => JSON.stringify(text.replaceAll("$", "$$$$"));

/**
 * The same service, installed by hand (FR14): for a Sowel without the Docker
 * socket. Sowel keeps nothing of it, so the secrets are new at each call.
 */
export function buildManualInstall(
  entry: ServiceCatalogEntry,
  given: Record<string, unknown>,
  external: Record<string, Record<string, string>>,
  /** Sowel's address as the admin reached it, if known (spec 240). */
  sowelUrl = SOWEL_URL_TO_FILL,
): ManualInstall {
  const { manifest } = entry;
  const name = `sowel-${entry.id}`;
  const instance = {
    id: name,
    name: entry.name,
    inputs: resolveInputs(manifest, given),
    secrets: generateSecrets(manifest),
  };
  const values = templateValues(
    instance,
    external,
    (port) => `${name}:${port}`,
    manifest,
    sowelUrl,
    SOWEL_TOKEN_TO_FILL,
  );
  const files = buildFiles(manifest, values).map((file) => ({
    target: file.path,
    path: `./${entry.id}/${file.path.split("/").pop()}`,
    content: String(file.content),
  }));
  const devices = manifest.inputs
    .map((input) => (input.type === "serial" ? instance.inputs[input.key] : null))
    .filter(isSerialDevicePath);
  const published = manifest.ports.filter(
    (p) => p.publish && instance.inputs[p.publish.input] === true,
  );

  const lines = [
    "# Save as docker-compose.override.yml, beside the docker-compose.yml of Sowel.",
    "# If you already have one, add this service and this volume to it.",
    "services:",
    `  ${entry.id}:`,
    `    image: ${imageRef(entry, entry.digest)}`,
    `    container_name: ${name}`,
    "    restart: unless-stopped",
    `    mem_limit: ${manifest.memoryMb}m`,
    '    cap_drop: ["ALL"]',
    '    security_opt: ["no-new-privileges"]',
  ];
  const block = (key: string, items: string[]): void => {
    if (items.length > 0) lines.push(`    ${key}:`, ...items.map((item) => `      - ${item}`));
  };
  if (manifest.user) lines.push(`    user: ${quote(manifest.user)}`);
  if (manifest.network === "host") lines.push("    network_mode: host");
  block("cap_add", manifest.capabilities ?? []);
  block("environment", fillEnv(manifest.env, values).map(quote));
  block(
    "devices",
    devices.map((path) => quote(`${path}:${path}`)),
  );
  block(
    "ports",
    published.map((p) => quote(`${p.publish!.hostPort}:${p.port}/${p.protocol}`)),
  );
  block("volumes", [
    ...manifest.volumes.map((v) => quote(`${volumeName(name, v.name)}:${v.path}`)),
    ...files.map((file) => quote(`${file.path}:${file.target}:ro`)),
  ]);
  lines.push("volumes:", ...manifest.volumes.map((v) => `  ${volumeName(name, v.name)}:`));

  return {
    compose: `${lines.join("\n")}\n`,
    files: files.map(({ path, content }) => ({ path, content })),
    provides: manifest.provides.map((provide) => ({
      capability: provide.capability,
      values: Object.fromEntries(
        Object.entries(provide.values).map(([key, text]) => [key, fillTemplate(text, values)]),
      ),
    })),
  };
}
