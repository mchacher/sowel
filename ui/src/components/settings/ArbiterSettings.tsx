import "../../i18n/energy";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Scale,
  ChevronDown,
  ChevronUp,
  ArrowUp,
  ArrowDown,
  BatteryMedium,
  Loader2,
} from "lucide-react";
import { getSettings, updateSettings } from "../../api";
import { useEquipments } from "../../store/useEquipments";
import { useBatteryControl } from "../../store/useBatteryControl";
import { InfoTooltip } from "../InfoTooltip";
import { formatPower } from "../../lib/format";
import {
  arbiterOrder,
  findHomeBattery,
  parseArbiterPriority,
  rankedLoads,
} from "../../../../src/shared/home-battery-rank";

/**
 * Spec 140 — arbiter card in Settings → Administration. Enable switch, the
 * user-owned priority list (up/down, no drag dependency), thresholds under an
 * advanced fold. The arbiter reads the MAIN ENERGY METER (grid export), so the
 * card gates on that — not on a production meter, which is only used for the
 * display bar. A home whose solar shows up as grid export (one bidirectional
 * clamp, no separate production meter) can and should enable it.
 *
 * Spec 258: a home battery is a line of the list. It claims nothing, its place
 * says which loads may take the sun before it.
 */
const PREFIX = "energy.arbiter.";
/** Each threshold with a hard minimum, so clearing a field can never persist a
 *  0 that silently kills the feature (staleAfterS=0 → permanently degraded). */
const ADVANCED: Array<{ key: string; fallback: number; min: number }> = [
  { key: "engageMarginW", fallback: 100, min: 0 },
  { key: "engageHoldS", fallback: 120, min: 5 },
  { key: "releaseHoldS", fallback: 600, min: 5 },
  { key: "smoothingS", fallback: 60, min: 1 },
  { key: "overrideTtlS", fallback: 7200, min: 60 },
  { key: "staleAfterS", fallback: 300, min: 30 },
  { key: "divergenceConfirmS", fallback: 60, min: 5 },
];

export function ArbiterSettings() {
  const { t } = useTranslation();
  const equipments = useEquipments((s) => s.equipments);
  const fetchEquipments = useEquipments((s) => s.fetchEquipments);
  const commanded = useBatteryControl((s) => s.control?.enabled === true);
  const [settings, setSettings] = useState<Record<string, string> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  /** The arrow last used, and what the move did, for the keyboard and the ear. */
  const [moved, setMoved] = useState<{ id: string; dir: -1 | 1; said: string } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    fetchEquipments();
    getSettings()
      .then(setSettings)
      .catch(() => setSettings({}));
  }, [fetchEquipments]);

  const hasGridMeter = useMemo(
    () => equipments.some((e) => e.type === "main_energy_meter"),
    [equipments],
  );
  const profiled = useMemo(() => equipments.filter((e) => e.energyProfile), [equipments]);

  const enabled = settings?.[PREFIX + "enabled"] === "true";

  /** Everything the list can hold: the flexible loads, and a home battery. */
  const ranked = useMemo(
    () => equipments.filter((e) => e.energyProfile || e.type === "home_battery"),
    [equipments],
  );

  // Displayed order = the one the arbiter applies: persisted ids (that are still
  // ranked), then any profiled id not yet persisted. With a battery, what is not
  // persisted takes the place the arbiter gives it (spec 258), so that saving
  // this order changes no decision.
  const priority: string[] = useMemo(() => {
    const ids = parseArbiterPriority(settings?.[PREFIX + "priority"]) ?? [];
    const kept = ids.filter((id) => ranked.some((e) => e.id === id));
    return arbiterOrder(kept, rankedLoads(equipments), findHomeBattery(equipments)?.id ?? null);
  }, [settings, equipments, ranked]);

  // The row moved in the page, and took the focus of its arrow away with it.
  useEffect(() => {
    if (!moved) return;
    listRef.current
      ?.querySelector<HTMLButtonElement>(`[data-move="${moved.id}:${moved.dir}"]`)
      ?.focus();
  }, [moved]);

  const put = async (patch: Record<string, string>): Promise<boolean> => {
    setSaving(true);
    setError(null);
    try {
      await updateSettings(patch);
      setSettings((prev) => ({ ...(prev ?? {}), ...patch }));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSaving(false);
    }
  };

  // Persist the displayed order whenever it drifts from what is stored — new
  // profiled loads appear appended, and the arbiter honors ONLY the stored
  // list (anything absent ties at the bottom). Without this, the numbered list
  // shown to the user is not the order the arbiter actually uses.
  // Spec 258: a battery nobody has moved is left out. Saved, its default place
  // would become the user's choice, and the next load declared would land below it.
  useEffect(() => {
    if (settings === null || profiled.length === 0) return;
    const stored = (parseArbiterPriority(settings[PREFIX + "priority"]) ?? []).filter((id) =>
      ranked.some((e) => e.id === id),
    );
    const batteryId = findHomeBattery(equipments)?.id;
    const kept = priority.filter((id) => id !== batteryId || stored.includes(id));
    if (JSON.stringify(stored) !== JSON.stringify(kept)) {
      void put({ [PREFIX + "priority"]: JSON.stringify(kept) });
    }
  }, [settings, equipments, profiled, ranked, priority]);

  const move = async (index: number, dir: -1 | 1) => {
    if (saving) return;
    const next = [...priority];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    if (!(await put({ [PREFIX + "priority"]: JSON.stringify(next) }))) return;
    const id = next[target];
    const name = ranked.find((e) => e.id === id)?.name ?? "";
    const said = t("arbiter.position", { name, n: target + 1, total: next.length });
    setMoved({ id, dir, said });
  };

  const commitThreshold = (key: string, min: number, fallback: number, el: HTMLInputElement) => {
    const v = Number(el.value);
    if (el.value.trim() === "" || !Number.isFinite(v) || v < min) {
      // Refuse an empty/too-low value (would disable the feature); snap back.
      el.value = String(Number(settings?.[PREFIX + key] ?? fallback));
      return;
    }
    void put({ [PREFIX + key]: String(Math.round(v)) });
  };

  if (settings === null) {
    return (
      <div className="card p-4">
        <div className="flex items-center gap-2 text-text-secondary text-small">
          <Loader2 size={14} className="animate-spin" />
          {t("common.loading")}
        </div>
      </div>
    );
  }

  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 mb-1">
        <Scale size={18} strokeWidth={1.5} className="text-text-secondary" />
        <h2 className="text-lead font-semibold text-text">{t("arbiter.title")}</h2>
        {hasGridMeter && (
          <label className="ml-auto flex items-center gap-2 text-caption text-text-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              disabled={saving}
              onChange={(e) => void put({ [PREFIX + "enabled"]: String(e.target.checked) })}
            />
            {t("arbiter.enable")}
          </label>
        )}
      </div>
      <p className="text-caption text-text-tertiary mb-4">{t("arbiter.hint")}</p>

      {!hasGridMeter ? (
        <p className="text-small text-text-secondary">{t("arbiter.noGridMeter")}</p>
      ) : (
        <>
          <h3 className="text-small font-medium text-text mb-2">{t("arbiter.priorityTitle")}</h3>
          {profiled.length === 0 ? (
            <p className="text-caption text-text-tertiary mb-3">{t("arbiter.noProfiles")}</p>
          ) : (
            <ul ref={listRef} className="mb-3 space-y-1">
              {priority.map((id, i) => {
                const eq = ranked.find((e) => e.id === id);
                if (!eq) return null;
                const isBattery = eq.type === "home_battery";
                return (
                  <li
                    key={id}
                    className="flex items-center gap-2 px-3 py-1.5 border border-border-light rounded-md text-small text-text"
                  >
                    <span className="text-text-tertiary text-caption w-4">{i + 1}.</span>
                    {isBattery && (
                      <BatteryMedium
                        size={16}
                        strokeWidth={1.5}
                        className="flex-none text-energy-battery"
                        aria-hidden="true"
                      />
                    )}
                    {/* On a phone the arrows leave no room for both on one line. */}
                    <span className="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-baseline sm:gap-2">
                      <span className={`truncate ${isBattery ? "sm:flex-none" : ""}`}>
                        {eq.name}
                      </span>
                      {isBattery ? (
                        <span className="text-micro text-text-tertiary">
                          {t(
                            commanded ? "arbiter.batteryCommanded" : "arbiter.batteryNotCommanded",
                          )}
                        </span>
                      ) : (
                        <span className="text-micro text-text-tertiary">
                          {t(`energyProfile.${eq.energyProfile?.class ?? "deferrable"}`)}
                          {" – "}
                          <span className="tabular-nums">
                            {formatPower(eq.energyProfile?.nominalPowerW)}
                          </span>
                        </span>
                      )}
                    </span>
                    <span className="ml-auto flex gap-1">
                      <button
                        type="button"
                        data-move={`${id}:-1`}
                        onClick={() => void move(i, -1)}
                        aria-disabled={i === 0 || saving}
                        className="h-11 w-11 flex items-center justify-center text-text-tertiary aria-[disabled=false]:hover:text-text aria-disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded-sm"
                        aria-label={t("arbiter.moveUpNamed", { name: eq.name })}
                      >
                        <ArrowUp size={16} />
                      </button>
                      <button
                        type="button"
                        data-move={`${id}:1`}
                        onClick={() => void move(i, 1)}
                        aria-disabled={i === priority.length - 1 || saving}
                        className="h-11 w-11 flex items-center justify-center text-text-tertiary aria-[disabled=false]:hover:text-text aria-disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded-sm"
                        aria-label={t("arbiter.moveDownNamed", { name: eq.name })}
                      >
                        <ArrowDown size={16} />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="sr-only" aria-live="polite">
            {moved?.said}
          </p>

          <button
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex items-center gap-1 text-caption text-primary hover:text-primary-hover"
          >
            {showAdvanced ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {t("arbiter.advanced")}
          </button>
          {showAdvanced && (
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-3">
              {ADVANCED.map(({ key, fallback, min }) => (
                <div key={key}>
                  <div className="flex items-center gap-1 mb-1">
                    <label className="text-micro text-text-tertiary" htmlFor={`arb-${key}`}>
                      {t(`arbiter.settings.${key}`)}
                    </label>
                    <InfoTooltip
                      text={t(`arbiter.settings.${key}Help`)}
                      label={t(`arbiter.settings.${key}`)}
                    />
                  </div>
                  <input
                    id={`arb-${key}`}
                    type="number"
                    min={min}
                    defaultValue={Number(settings[PREFIX + key] ?? fallback)}
                    onBlur={(e) => commitThreshold(key, min, fallback, e.target)}
                    className="w-full px-2 py-1 border border-border rounded-sm text-small text-text bg-background"
                  />
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {error && <p className="text-caption text-error mt-2">{error}</p>}
    </div>
  );
}
