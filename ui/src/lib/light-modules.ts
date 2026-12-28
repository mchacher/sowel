/** A light on several modules (spec 266): the shared rule, and how a surface sends it. */
import type { Send } from "../../../src/shared/light-modules";

export { dimmerSends, isLight, lightIsOn, switchSends } from "../../../src/shared/light-modules";

/**
 * Sends one order as before, several together. Every one is tried; when some
 * fail, the first failure is thrown, once the others have gone.
 */
export async function sendAll(
  sends: readonly Send[],
  execute: (alias: string, value: unknown) => Promise<void>,
): Promise<void> {
  const results = await Promise.allSettled(sends.map(({ alias, value }) => execute(alias, value)));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}
