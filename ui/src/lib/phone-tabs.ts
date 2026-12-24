export type PhoneTab = "dashboard" | "home" | "energy" | "cameras" | "modes";

/**
 * The tabs of the phone bar, « Plus » aside (spec 248). Five tabs at most with
 * it: when the house has both energy data and cameras, Modes gives up its place
 * and opens the « Plus » menu instead.
 */
export function phoneTabs({ energy, cameras }: { energy: boolean; cameras: boolean }): PhoneTab[] {
  const tabs: PhoneTab[] = ["dashboard", "home"];
  if (energy) tabs.push("energy");
  if (cameras) tabs.push("cameras");
  if (!(energy && cameras)) tabs.push("modes");
  return tabs;
}
