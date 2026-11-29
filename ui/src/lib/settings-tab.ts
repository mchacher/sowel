/** The tabs of My account (spec 220): every role sees the three. */
export type AccountTab = "profile" | "notifications" | "security";

const ACCOUNT_TABS: readonly AccountTab[] = ["profile", "notifications", "security"];

/**
 * Which tab a fresh My account page opens on (spec 163, then 220).
 *
 * `?tab=` is an entry point, not synced state: it decides the initial tab and
 * is never written back on click. The old `?tab=account#notifications` link
 * (before spec 220) still lands on Notifications.
 */
export function initialAccountTab(param: string | null, hash = ""): AccountTab {
  if (param !== null && (ACCOUNT_TABS as readonly string[]).includes(param)) {
    return param as AccountTab;
  }
  if (hash === "#notifications") return "notifications";
  return "profile";
}

/** Where each old admin tab of Settings went (spec 220). */
const LEGACY_ADMIN_TABS: Record<string, string> = {
  general: "/house",
  energy: "/contract",
  solar: "/solar",
  admin: "/users",
};

/**
 * The page an old `/settings?tab=` link must open now, or `null` to stay on My
 * account. A standard user never saw those tabs (they fell back to Account),
 * so a bookmark of theirs stays here instead of bouncing off an admin route.
 */
export function legacySettingsTarget(param: string | null, isAdmin: boolean): string | null {
  if (!isAdmin || param === null) return null;
  return LEGACY_ADMIN_TABS[param] ?? null;
}

/**
 * Where the Settings tab bar must scroll so a tab shows in full (spec 206), or
 * `null` when it already does. Only the bar moves: `scrollIntoView` would also
 * scroll the page's `<main>`, undoing a `#notifications` deep link.
 *
 * `itemLeft` is the tab's offset inside the bar's content, padding included;
 * `pad` keeps the tab clear of the bar's side padding.
 */
export function revealScrollLeft(
  scrollLeft: number,
  viewWidth: number,
  itemLeft: number,
  itemWidth: number,
  pad: number,
): number | null {
  if (itemLeft - pad < scrollLeft) return Math.max(0, itemLeft - pad);
  if (itemLeft + itemWidth + pad > scrollLeft + viewWidth) {
    return itemLeft + itemWidth + pad - viewWidth;
  }
  return null;
}
