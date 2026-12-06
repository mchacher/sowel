import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink, Router } from "lucide-react";
import { useAnnexes } from "../../store/useAnnexes";
import { SliceHeader } from "../home/Panel";
import { RecipeIconTile } from "../recipes/RecipeIconTile";
import { CountdownTimer } from "../recipes/recipe-form-fields";
import { annexInstanceState, annexInstancesOfZone } from "../../lib/annex-automations";

/**
 * Spec 230 (FR12) — the recipes that run on an annex's box, on a mirrored
 * zone's page, under Sowel's own: each with its name and state, and a link to
 * the box where it is set. Read-only: no toggle, no edit.
 */
export function AnnexRecipesSection({ zoneId, annexId }: { zoneId: string; annexId: string }) {
  const { t, i18n } = useTranslation();
  const annex = useAnnexes((s) => s.annexes.find((a) => a.id === annexId));
  const loaded = useAnnexes((s) => s.loaded);
  const refresh = useAnnexes((s) => s.refresh);
  const automations = useAnnexes((s) => s.automations[annexId]);
  const fetchAutomations = useAnnexes((s) => s.fetchAutomations);

  useEffect(() => {
    if (!loaded) void refresh();
  }, [loaded, refresh]);
  // Read again when the language changes: the box's recipe names follow it.
  useEffect(() => {
    void fetchAutomations(annexId);
  }, [annexId, fetchAutomations, i18n.language]);

  const instances = useMemo(
    () => annexInstancesOfZone(automations, zoneId, annex?.zoneId),
    [automations, zoneId, annex?.zoneId],
  );

  if (instances.length === 0) return null;

  return (
    <div>
      <SliceHeader
        icon={<Router size={16} strokeWidth={1.5} />}
        label={t("annexes.automations.title")}
        count={instances.length}
      />
      <div className="slice-rows">
        {instances.map((inst) => {
          const state = annexInstanceState(inst);
          // A disabled recipe fades; its link to the box keeps its contrast.
          const faded = state === "disabled" ? "opacity-50" : "";
          return (
            <div
              key={inst.id}
              className="grid grid-cols-[32px_1fr_auto] gap-x-[0.85rem] gap-y-0.5 items-center px-[1.1rem] py-2 min-h-[52px]"
            >
              <RecipeIconTile
                icon={inst.icon}
                enabled={state !== "disabled"}
                alarm={state === "error"}
                className={`row-span-2 self-center ${faded}`}
              />
              <span
                className={`col-start-2 row-start-1 min-w-0 truncate text-body font-medium text-text ${faded}`}
              >
                {inst.recipeName}
              </span>
              <span
                className={`col-start-2 row-start-2 min-w-0 flex items-center gap-1.5 text-caption ${state === "error" ? "text-error font-medium" : "text-text-secondary"} ${faded}`}
                title={inst.error ?? undefined}
              >
                <span className="min-w-0 truncate">
                  {state === "error"
                    ? t("annexes.automations.error", { reason: inst.error })
                    : t(`annexes.automations.${state}`)}
                </span>
                {/* #1373: a running timer counts down, as on Sowel's own recipe rows. */}
                {state === "enabled" && inst.timerExpiresAt && (
                  <CountdownTimer expiresAt={inst.timerExpiresAt} />
                )}
              </span>
              {annex && (
                <a
                  href={annex.address}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={t("annexes.automations.help")}
                  aria-label={t("annexes.automations.setOnBox")}
                  // On a phone the icon alone, so the recipe's name keeps the row.
                  className="col-start-3 row-start-1 row-span-2 justify-self-end inline-flex items-center gap-1 p-2 -m-2 sm:p-0 sm:m-0 text-caption font-medium text-primary hover:underline"
                >
                  <ExternalLink size={14} strokeWidth={1.5} aria-hidden="true" />
                  <span className="hidden sm:inline">{t("annexes.automations.setOnBox")}</span>
                </a>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
