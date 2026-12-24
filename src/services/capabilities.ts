import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Logger } from "../core/logger.js";
import type { CapabilityInfo } from "../shared/types.js";

/**
 * What the pages say of each capability (spec 243). Bundled with Sowel, never
 * fetched: a capability it does not list goes by the name of its service.
 */
export function loadCapabilities(
  logger: Logger,
  path: string = resolve(process.cwd(), "services/capabilities.json"),
): Record<string, CapabilityInfo> {
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as Record<string, CapabilityInfo>;
  } catch (err) {
    logger.warn({ err }, "Service capabilities not readable");
    return {};
  }
}
