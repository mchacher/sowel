import "../../i18n/updates";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleArrowUp, Loader2 } from "lucide-react";
import { updatePlugin } from "../../api";
import { serviceKey, useUpdates } from "../../store/useUpdates";
import { localizedName } from "../../lib/plugin-categories";
import type { PluginInfo } from "../../types";
import { btnSecondary } from "../ui/buttons";
import type { ServiceUpdate } from "./banner-updates";

/**
 * Bulk update affordance for the Connections page (issue #749, spec 243), whose
 * services count as well, and the Recipes page (spec 242).
 *
 * The banner counts exactly what the navigation badge counts
 * (`packageUpdates`): everything on that page with a newer version. The two
 * disagreeing was confusing, the badge saying "2 updates" while the page showed
 * nothing.
 *
 * It shows from the first update on, in red so that it is seen (spec 249). With
 * a single one it carries the button, and the row leaves its own out.
 *
 * What it can *act* on is narrower: spec 136 requires an explicit TOFU
 * re-confirmation of the tarball fingerprint for each personal-source package,
 * which is a per-plugin decision and cannot be batched. Those are named in the
 * banner and updated from their own row instead, like a service whose new
 * version has something to ask.
 */
export function UpdateAllBanner({
  plugins,
  lang,
  onRefresh,
  kind = "connections",
  services = [],
}: {
  plugins: PluginInfo[];
  lang: string;
  onRefresh: () => void | Promise<void>;
  kind?: "connections" | "recipes";
  /** The services with an update. */
  services?: ServiceUpdate[];
}) {
  const { t } = useTranslation();
  const [running, setRunning] = useState(false);
  const items = useUpdates((s) => s.items);
  const keep = useUpdates((s) => s.set);
  const [failed, setFailed] = useState(0);

  // Same rule as the navigation badge.
  const pending = plugins.filter((p) => p.latestVersion);
  const batchable = pending.filter((p) => p.source !== "personal");
  const ready = services.flatMap((s) => s.update ?? []);
  const count = pending.length + services.length;
  const doable = batchable.length + ready.length;
  const asking = pending.length - batchable.length + services.filter((s) => s.asks).length;
  // One started from its row, or from here before the page was left.
  const updating =
    running ||
    pending.some((p) => items[p.manifest.id] === "busy") ||
    services.some((s) => items[serviceKey(s.id)] === "busy");

  // Nothing left, or a last service under way: its row says so.
  if (count === 0) return null;
  const names = [
    ...pending.map((p) => ({
      name: localizedName(p.manifest, lang),
      version: p.latestVersion ?? "",
    })),
    ...services,
  ];

  const handleUpdateAll = async () => {
    setRunning(true);
    setFailed(0);
    let failures = 0;
    const done: string[] = [];
    try {
      // Sequential on purpose: each update restarts a plugin server-side.
      for (const plugin of batchable) {
        const { id } = plugin.manifest;
        keep(id, "busy");
        try {
          await updatePlugin(id);
          done.push(id);
        } catch (err) {
          keep(id, { error: err instanceof Error ? err.message : t("plugins.actionFailed") });
          // Keep going — one failing package must not strand the others — but
          // say so afterwards: a stale registry SHA256 fails every package and
          // used to leave the banner looking like nothing had happened.
          failures += 1;
        }
      }
      for (const update of ready) if (!(await update())) failures += 1;
      setFailed(failures);
      // Give the restarted plugins a moment before re-reading their state.
      await new Promise((r) => setTimeout(r, 1500));
      await onRefresh();
    } finally {
      // Only now: before, the row would offer again the version just installed.
      for (const id of done) keep(id, null);
      setRunning(false);
    }
  };

  return (
    <div className="card flex flex-col gap-3 sm:flex-row sm:items-center mb-6 px-4 py-3">
      <div className="flex gap-3 min-w-0 flex-1">
        <CircleArrowUp size={18} strokeWidth={1.5} className="text-error shrink-0 mt-px" />
        <div className="min-w-0">
          <p className="text-body font-semibold text-error">
            {t(kind === "recipes" ? "recipes.house.updates" : "plugins.updatesAvailable", {
              count,
            })}
          </p>
          <p className="text-caption text-text-tertiary break-words">
            {count === 1
              ? t("updates.one", { name: names[0].name, version: names[0].version })
              : names.map((n) => n.name).join(", ")}
          </p>
          {failed > 0 && (
            <p role="status" className="text-caption text-warning-ink">
              {t("plugins.updateAllFailed", { count: failed })}
            </p>
          )}
          {asking > 0 && (
            <p className="text-caption text-text-tertiary">
              {t("plugins.updateAllAskingHint", { count: asking })}
            </p>
          )}
        </div>
      </div>
      {doable > 0 && (
        <button
          type="button"
          onClick={() => void handleUpdateAll()}
          disabled={updating}
          className={`${btnSecondary} shrink-0`}
        >
          {updating && <Loader2 size={14} className="animate-spin" />}
          {updating
            ? t("plugins.updating")
            : doable < count
              ? t("plugins.updateOthers")
              : t(count === 1 ? "plugins.update" : "plugins.updateAll")}
        </button>
      )}
    </div>
  );
}
