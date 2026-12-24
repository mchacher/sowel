import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleArrowUp, Loader2 } from "lucide-react";
import { updatePlugin } from "../../api";
import { serviceKey, useUpdates } from "../../store/useUpdates";
import { btnSecondary } from "../shared-access/ui";
import { localizedName } from "../../lib/plugin-categories";
import type { PluginInfo } from "../../types";

/**
 * Bulk update affordance for the Connections page (issue #749, spec 243), whose
 * services count as well, and the Recipes page (spec 242).
 *
 * The banner counts exactly what the navigation badge counts
 * (`packageUpdates`): everything on that page with a newer version. The two
 * disagreeing was confusing, the badge saying "2 updates" while the page showed
 * nothing.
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
  onRefresh: () => void;
  kind?: "connections" | "recipes";
  /** The services with an update; `update` null when their own page has to ask something. */
  services?: { id: string; name: string; update: (() => Promise<boolean>) | null }[];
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
  const asking = count - batchable.length - ready.length;
  // One started from its row, or from here before the page was left.
  const updating =
    running ||
    pending.some((p) => items[p.manifest.id] === "busy") ||
    services.some((s) => items[serviceKey(s.id)] === "busy");

  // A single pending update is already fully served by its own row.
  if (count < 2 && !running) return null;

  const handleUpdateAll = async () => {
    setRunning(true);
    setFailed(0);
    let failures = 0;
    try {
      // Sequential on purpose: each update restarts a plugin server-side.
      for (const plugin of batchable) {
        const { id } = plugin.manifest;
        keep(id, "busy");
        try {
          await updatePlugin(id);
          keep(id, null);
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
      onRefresh();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="card flex flex-col gap-3 sm:flex-row sm:items-center mb-6 px-4 py-3">
      <div className="flex gap-3 min-w-0 flex-1">
        <CircleArrowUp size={18} strokeWidth={1.5} className="text-primary shrink-0 mt-px" />
        <div className="min-w-0">
          <p className="text-body font-semibold text-text">
            {t(kind === "recipes" ? "recipes.house.updates" : "plugins.updatesAvailable", {
              count,
            })}
          </p>
          <p className="text-caption text-text-tertiary break-words">
            {[
              ...pending.map((p) => localizedName(p.manifest, lang)),
              ...services.map((s) => s.name),
            ].join(", ")}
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
      {batchable.length + ready.length > 0 && (
        <button
          type="button"
          onClick={() => void handleUpdateAll()}
          disabled={updating}
          className={`${btnSecondary} inline-flex items-center justify-center gap-1.5 shrink-0`}
        >
          {updating && <Loader2 size={14} className="animate-spin" />}
          {updating
            ? t("plugins.updating")
            : asking > 0
              ? t("plugins.updateOthers")
              : t("plugins.updateAll")}
        </button>
      )}
    </div>
  );
}
