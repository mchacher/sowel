import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, TimerReset, X } from "lucide-react";
import { WidgetCard } from "./WidgetCard";
import { TapGlyph } from "./TapGlyph";
import { OfflineTile } from "./OfflineTile";
import { useTileOffline } from "./offline-tile";
import { EquipmentStatusBadge } from "../equipments/EquipmentStatusBadge";
import { armTimedCommand, cancelTimedCommand } from "../../api";
import { TimedCountdown } from "../equipments/TimedCountdown";
import { useEquipments } from "../../store/useEquipments";
import { useGuardedAction } from "../../hooks/useGuardedAction";
import { useIsMobile } from "../../hooks/useIsMobile";
import { gatePressNeedsConfirm } from "./gate-confirm";
import type { EquipmentWithDetails } from "../../types";

/**
 * Spec 174 phase 2 (FR-14) — the timed tile.
 *
 * Pinned BESIDE the ordinary tile for the same equipment, never instead of it:
 * the two answer different questions ("open it" and "open it for a quarter of
 * an hour"), and a user who wants both should not have to choose.
 *
 * The configured duration is printed in the sublabel so a press is never a
 * surprise, and the countdown is the shared `TimedCountdown` — the whole reason
 * phase 1 refused to write any UI was five copies of it.
 */
export function TimedEquipmentWidget({
  label,
  sublabel,
  equipment,
  editMode,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  /** Edit mode disables actuation so the tile can be dragged and renamed. */
  editMode?: boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  // Spec 178 FR-4/FR-5 — the press that walked off the ladder leaves NO window
  // behind, so without this the tile would snap back to its resting face and
  // read "Run for 15 min" one press after the user deliberately stopped the
  // countdown. On the gate this exists for, that resting face is a trap: the
  // gate is standing open, and the impulse the tile offers would close it and
  // arm a fresh window that re-opens it later. The tile says what just
  // happened until the next press.
  const [gaveUp, setGaveUp] = useState(false);
  // Spec 196 — the first press actuates the gate, so a guarded gate asks first.
  // Not the presses after it (they extend or stop the window, nothing is sent)
  // nor the cancel: the confirmation precedes the arming, not its undoing.
  const { guardGate, element: confirmElement } = useGuardedAction();

  const offline = useTileOffline(equipment);
  const isMobile = useIsMobile();
  const configured = equipment.timedCommand;
  const running = equipment.timedAction;
  const minutes = configured ? Math.round(configured.durationMs / 60_000) : 0;
  // Nothing to arm: the equipment page cleared the configuration under a tile
  // that is still pinned, or the equipment was disabled. The tile says so and
  // does nothing — pressing it must never fall back to actuating outright.
  const inert = !configured || !equipment.enabled;

  const run = async (action: () => Promise<unknown>) => {
    if (busy || editMode || inert) return;
    setBusy(true);
    setError(false);
    try {
      const outcome = await action();
      // The engine answers what the press did rather than leaving the tile to
      // infer it from an absent window, which is indistinguishable from a
      // window that just expired.
      setGaveUp(typeof outcome === "object" && outcome !== null && "disarmed" in outcome);
      // The engine also broadcasts the window, but the person who just pressed
      // should not wait a batch to see it.
      await useEquipments.getState().fetchEquipments();
    } catch {
      // The row stays as it is and the tile says so: a control that silently
      // does nothing is worse than one that admits the order did not go out.
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  // A second press extends the window (FR-5, nothing dispatched), which is what
  // somebody standing in front of an open gate means by pressing again.
  const arm = () => {
    const press = () => void run(() => armTimedCommand(equipment.id));
    if (running || busy || editMode || inert) return press();
    const value = configured?.value;
    guardGate(equipment, typeof value === "string" ? value : null, press, sublabel);
  };
  const cancel = () => run(() => cancelTimedCommand(equipment.id, true));

  // Spec 178 — what the NEXT press does, in words, because with a ladder the
  // presses stop being interchangeable. `nextDurationMs === null` is the top
  // rung: the next press stops the countdown and leaves the gate open, which is
  // not what the cancel button beside it does (that one closes).
  const nextPress = running
    ? running.nextDurationMs === null
      ? t("dashboard.timed.giveUp")
      : t("dashboard.timed.next", { count: Math.round(running.nextDurationMs / 60_000) })
    : t("dashboard.timed.arm", { count: minutes });

  // #1578: an offline equipment arms nothing. A countdown already running stays, with its cancel.
  if (offline && !running)
    return <OfflineTile label={label} sublabel={sublabel} equipment={equipment} />;

  return (
    <>
      <WidgetCard
        label={label}
        sublabel={
          sublabel ?? (configured ? t("dashboard.timed.sublabel", { count: minutes }) : undefined)
        }
        onClick={!running && !editMode && !inert ? arm : undefined}
        // Spec 196 — on a phone the corner says what a tap does: at once, or
        // after a confirmation on a guarded gate. The desktop tile keeps its
        // explicit arm button as the only cue.
        corner={
          !running && !editMode && !inert ? (
            <TapGlyph
              kind={
                gatePressNeedsConfirm(
                  equipment,
                  typeof configured?.value === "string" ? configured.value : null,
                )
                  ? "confirm"
                  : "now"
              }
              className="sm:hidden"
            />
          ) : undefined
        }
      >
        {/* Four things do not fit in the shell's 160 px on a phone. Of title,
            state and controls, the title is truncated, the state is the answer
            and the controls are the point — so the illustration is what goes,
            and only at that width. Its row stays: flexible (`flex-1 min-h-0`),
            it absorbs the slack on a 240 px desktop tile and collapses to a
            gap on a phone, while the state and the controls never shrink.
            Before this the icon held its 40 px, the stack overflowed, and the
            shell's `overflow-hidden` cut the arm button in half. */}
        <div className="flex-1 min-h-0 flex items-center justify-center overflow-hidden">
          {busy ? (
            <Loader2 size={32} className="hidden sm:block animate-spin text-text-tertiary" />
          ) : (
            <TimerReset
              size={40}
              strokeWidth={1.5}
              className="hidden sm:block text-text-tertiary"
            />
          )}
        </div>

        <div className="shrink-0 flex flex-wrap justify-center gap-1 pt-1">
          {/* Its word would take one more line on a phone, and the shell cut the buttons (#1585). */}
          {offline && (
            <EquipmentStatusBadge
              status="offline"
              reason={equipment.statusReason}
              iconOnly={isMobile}
            />
          )}
          {running ? (
            <span className="text-caption font-medium px-2.5 py-0.5 rounded-full bg-active-bg text-active-ink">
              <TimedCountdown action={running} />
            </span>
          ) : (
            <span className="text-caption font-medium px-2.5 py-0.5 rounded-full bg-border-light text-text-tertiary text-center">
              {inert
                ? t("dashboard.timed.unavailable")
                : error
                  ? t("dashboard.timed.failed")
                  : gaveUp
                    ? t("dashboard.timed.gaveUp")
                    : t("dashboard.timed.idle", { count: minutes })}
            </span>
          )}
        </div>

        <div className="shrink-0 flex justify-center gap-3 pt-1">
          <button
            onClick={arm}
            disabled={busy || editMode || inert || offline}
            title={nextPress}
            className={`w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${
              running ? "!border-active !text-active-ink !bg-active-bg" : ""
            }`}
          >
            <TimerReset size={16} strokeWidth={1.5} />
          </button>
          {running && (
            <button
              onClick={cancel}
              disabled={busy || editMode}
              title={t("dashboard.timed.cancel")}
              className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          )}
        </div>
      </WidgetCard>
      {confirmElement}
    </>
  );
}
