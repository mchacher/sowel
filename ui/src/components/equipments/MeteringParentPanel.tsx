import "../../i18n/equipment";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { GitMerge, Loader2 } from "lucide-react";
import { updateEquipment } from "../../api";
import { derivesEnergyFromPower, isSubmeterEquipment } from "../../lib/metering";
import type { EquipmentWithDetails } from "../../types";
import { ConfigRow } from "./ConfigRow";
import { InfoTooltip } from "../InfoTooltip";

/**
 * Spec 173 — declare that this meter's consumption is already counted by
 * another one (a gîte clamp upstream of the water-heater clamp fed from it).
 *
 * The by-usage breakdown then renders the parent net of its children instead of
 * counting the same kilowatt-hours twice. Admin only, and only on equipments
 * that are submeters — the caller gates the mount on the second condition too,
 * this is the belt to that pair of braces.
 *
 * The select offers only meters that cannot make a loop: not this equipment,
 * and none of its descendants. A cycle is refused by the API anyway (400), but
 * an option you can pick and that always fails is a worse UI than no option.
 */
export function MeteringParentPanel({
  equipment,
  equipments,
  onUpdated,
  defaultOpen = false,
}: {
  equipment: EquipmentWithDetails;
  equipments: EquipmentWithDetails[];
  onUpdated: () => void;
  /** Open on arrival; the equipment page keeps its Configuration rows closed. */
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const candidates = useMemo(() => {
    const descendants = new Set<string>([equipment.id]);
    // Walk down: anything whose parent chain reaches this equipment would close
    // a loop. Iterating to a fixed point costs nothing at this size.
    let grew = true;
    while (grew) {
      grew = false;
      for (const eq of equipments) {
        if (
          eq.meteringParentId &&
          descendants.has(eq.meteringParentId) &&
          !descendants.has(eq.id)
        ) {
          descendants.add(eq.id);
          grew = true;
        }
      }
    }
    return equipments
      .filter(
        (eq) =>
          !descendants.has(eq.id) &&
          // Spec 179 — a meter on a separate supply is outside the partition:
          // nothing the partition renders can be "already counted by it". The
          // API refuses it too (400); an option that always fails is a worse
          // UI than no option.
          !eq.separateSupply &&
          // A parent that later lost its power binding stops being offered, but
          // it is still the standing declaration: dropping it would leave the
          // select matching no option and quietly reading "counted nowhere
          // else" while the declaration is live.
          (isSubmeterEquipment(eq) || eq.id === equipment.meteringParentId),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [equipment.id, equipment.meteringParentId, equipments]);

  const current = equipment.meteringParentId ?? "";
  const separate = equipment.separateSupply === true;
  const localProduction = equipment.localProduction === true;
  // Spec 195 — only a power-only meter is split by sign (the API refuses the
  // rest). A flag already set stays visible so it can be withdrawn.
  const offerLocalProduction = localProduction || derivesEnergyFromPower(equipment);

  const save = async (patch: {
    meteringParentId?: string | null;
    separateSupply?: boolean;
    localProduction?: boolean;
  }) => {
    setSaving(true);
    setError(null);
    try {
      await updateEquipment(equipment.id, patch);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const parentName = equipments.find((eq) => eq.id === current)?.name;
  const base = separate
    ? t("equipments.metering.separateSupply.title")
    : (parentName ?? t("equipments.metering.nesting.none"));
  // Spec 195 — the folded row says the third declaration too.
  const summary =
    localProduction && !separate
      ? `${base}, ${t("equipments.metering.localProduction.summary")}`
      : base;

  return (
    <ConfigRow
      icon={GitMerge}
      title={t("equipments.metering.nesting.title")}
      summary={summary}
      defaultOpen={defaultOpen}
    >
      {/* Spec 179 — a separate-supply meter is outside the partition, so a
          containment declaration would sit there unused: the select yields to
          the toggle rather than offering a choice that does nothing. */}
      {!separate && (
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={current}
            disabled={saving}
            onChange={(e) =>
              void save({ meteringParentId: e.target.value === "" ? null : e.target.value })
            }
            aria-label={t("equipments.metering.nesting.title")}
            className="px-2 py-1 text-caption bg-background border border-border rounded-sm text-text max-w-[220px]"
          >
            <option value="">{t("equipments.metering.nesting.none")}</option>
            {candidates.map((eq) => (
              <option key={eq.id} value={eq.id}>
                {eq.name}
              </option>
            ))}
          </select>
          <InfoTooltip
            help
            align="start"
            text={t("equipments.metering.nesting.hint")}
            label={t("common.help")}
          />
          {saving && <Loader2 size={12} className="animate-spin text-text-tertiary" />}
        </div>
      )}

      {/* Spec 179 — declare the meter fed by a separate supply. */}
      <div
        className={`flex items-center gap-2 ${separate ? "" : "mt-3 pt-3 border-t border-border-light"}`}
      >
        <label className="flex items-center gap-2 text-small text-text cursor-pointer">
          <input
            type="checkbox"
            checked={separate}
            // Spec 195 — a panel's output on another supply never reaches the
            // house: the API refuses the pair, so the box waits for the other.
            disabled={saving || localProduction}
            onChange={(e) => void save({ separateSupply: e.target.checked })}
          />
          {t("equipments.metering.separateSupply.title")}
        </label>
        <InfoTooltip
          help
          align="start"
          text={t("equipments.metering.separateSupply.hint")}
          label={t("common.help")}
        />
        {separate && saving && <Loader2 size={12} className="animate-spin text-text-tertiary" />}
      </div>

      {/* Spec 195 — a panel wired behind this meter: its negative power is
          production. Meaningless off the house supply (the API refuses the
          pair), so the toggle yields to the separate-supply one. */}
      {!separate && offerLocalProduction && (
        <div className="flex items-center gap-2 mt-3 pt-3 border-t border-border-light">
          <label className="flex items-center gap-2 text-small text-text cursor-pointer">
            <input
              type="checkbox"
              checked={localProduction}
              disabled={saving}
              onChange={(e) => void save({ localProduction: e.target.checked })}
            />
            {t("equipments.metering.localProduction.title")}
          </label>
          <InfoTooltip
            help
            align="start"
            text={t("equipments.metering.localProduction.hint")}
            label={t("common.help")}
          />
        </div>
      )}
      {error && <p className="text-caption text-error mt-2">{error}</p>}
    </ConfigRow>
  );
}
