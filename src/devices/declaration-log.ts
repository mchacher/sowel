import type { Logger } from "../core/logger.js";
import { checkDeclaration, type DeclaredDevice } from "../shared/category-check.js";

/**
 * Spec 268: what a plugin declares and Sowel will not read as meant, told once
 * per device, point and finding. It only logs: the declaration is stored as it
 * is, and a check that fails must never cost a discovery.
 *
 * A warning says the reading or the order is ignored or wrong. What is outside
 * the contract and still works goes to `debug`: it is for the plugin's author.
 */
export function logDeclarationFindings(
  logger: Logger,
  told: Set<string>,
  integrationId: string,
  device: DeclaredDevice & { friendlyName: string },
): void {
  // Not the device's id: a discovery that fails gives a new one at each try.
  const deviceName = device.friendlyName;
  try {
    for (const { code, level, side, key, category, message } of checkDeclaration(device)) {
      const once = `decl:${integrationId}:${deviceName}:${side}:${key}:${code}`;
      if (told.has(once)) continue;
      told.add(once);
      logger[level === "error" ? "warn" : "debug"](
        { integrationId, deviceName, side, key, category, finding: code, detail: message },
        code === "type"
          ? "Declared data type contradicts category contract"
          : "Device declaration does not follow the category table",
      );
    }
  } catch (err) {
    logger.debug({ err, integrationId, deviceName }, "Device declaration not checked");
  }
}
