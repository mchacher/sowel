import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Timer } from "lucide-react";
import type {
  RecipeInfo,
  RecipeInstance,
  RecipeActionDef,
  EquipmentWithDetails,
} from "../../types";
import { equipmentLabelMap } from "../../lib/zone-path";
import { cycleOptionLabel, resolveCycle } from "./recipe-cycle";
import { formatDuration } from "../../lib/format";

/**
 * `<option>` list of an equipment dropdown (spec 139). Integrations name every
 * sensor alike ("Température"), so a bare name does not say which room it is
 * in; the zone is appended only to the names that actually repeat in this
 * list, since a compact dropdown truncates whatever it cannot fit.
 */
export function EquipmentOptions({
  equipments,
  zoneChains,
}: {
  equipments: EquipmentWithDetails[];
  zoneChains: Map<string, string[]>;
}) {
  const labels = equipmentLabelMap(equipments, zoneChains);
  return (
    <>
      {equipments.map((eq) => (
        <option key={eq.id} value={eq.id}>
          {labels.get(eq.id) ?? eq.name}
        </option>
      ))}
    </>
  );
}

// ============================================================
// Mode cycle pill (for recipe actions with type "cycle")
// ============================================================

const MODE_PILL_COLORS: Record<string, { bg: string; text: string }> = {
  // Tokens only, so the pills follow the theme (spec 196). Cocoon and night
  // stay neutral until the series palette gives them a hue of their own.
  eco: {
    bg: "color-mix(in srgb, var(--color-success) 10%, transparent)",
    text: "var(--color-success)",
  },
  comfort: { bg: "var(--color-primary-light)", text: "var(--color-primary)" },
  cocoon: { bg: "var(--color-border-light)", text: "var(--color-text-secondary)" },
  night: { bg: "var(--color-border-light)", text: "var(--color-text-secondary)" },
};
const DEFAULT_PILL = { bg: "var(--color-border-light)", text: "var(--color-text-secondary)" };

export function ModeCyclePill({
  instance,
  recipe,
  action,
  lang,
  sendAction,
  className = "",
}: {
  instance: RecipeInstance;
  recipe: RecipeInfo;
  action: RecipeActionDef;
  lang: string;
  sendAction: (
    instanceId: string,
    action: string,
    payload?: Record<string, unknown>,
  ) => Promise<void>;
  /** Extra classes from the host, e.g. a larger hit area on a phone row. */
  className?: string;
}) {
  const { t } = useTranslation();
  const [sending, setSending] = useState(false);

  const cycle = resolveCycle(instance, action);
  if (!cycle) return null;

  const colors = MODE_PILL_COLORS[cycle.value] ?? DEFAULT_PILL;
  const displayLabel = cycleOptionLabel(recipe, action, cycle.current, lang, t);

  const handleClick = async () => {
    if (sending) return;
    setSending(true);
    try {
      await sendAction(instance.id, action.id, { mode: cycle.next.value });
    } catch {
      // ignore — state refreshed via WebSocket
    } finally {
      setSending(false);
    }
  };

  return (
    <button
      onClick={handleClick}
      disabled={sending}
      className={`inline-flex items-center gap-1 px-2 py-[1.5px] rounded-full text-micro leading-tight font-semibold transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-default hover:brightness-95 active:scale-95 flex-shrink-0 ${className}`}
      style={{ backgroundColor: colors.bg, color: colors.text }}
      title={t("recipes.actions.cycleTo", {
        mode: cycle.next.label,
        defaultValue: `Click to switch to ${cycle.next.label}`,
      })}
    >
      {displayLabel}
    </button>
  );
}

// ============================================================
// Countdown timer — shows remaining time before auto-off
// ============================================================

export function CountdownTimer({ expiresAt }: { expiresAt: string }) {
  const [remaining, setRemaining] = useState(() => computeRemaining(expiresAt));

  useEffect(() => {
    setRemaining(computeRemaining(expiresAt));
    const id = setInterval(() => setRemaining(computeRemaining(expiresAt)), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  if (remaining <= 0) return null;

  return (
    <span className="flex items-center gap-1 text-micro font-medium text-active-ink tabular-nums flex-shrink-0">
      <Timer size={12} strokeWidth={1.5} />
      {formatCountdown(remaining)}
    </span>
  );
}

function computeRemaining(iso: string): number {
  return Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000));
}

function formatCountdown(s: number): string {
  return formatDuration(s);
}
