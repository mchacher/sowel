import "../../i18n/equipment";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Thermometer } from "lucide-react";
import { setDataBindingCategory } from "../../api";
import type { DataBindingWithValue, DataCategory, EquipmentWithDetails } from "../../types";
import { apiErrorText } from "../../lib/api-error";
import { measureChoices } from "../../lib/measure-categories";
import { ConfigRow } from "./ConfigRow";
import { measureBindings, measureLabelKey } from "./measure";
import { getSensorCategoryLabel } from "./sensorUtils";

/**
 * Spec 245 — what each temperature and humidity of the equipment measures. The
 * device cannot know where it was put: a probe in a freezer reads like one on a
 * shelf, and only the owner can keep it out of the room's average.
 */
export function MeasurePanel({
  equipment,
  onUpdated,
}: {
  equipment: EquipmentWithDetails;
  onUpdated: () => void;
}) {
  const { t } = useTranslation();
  const bindings = measureBindings(equipment);
  if (bindings.length === 0) return null;

  const summary = [...new Set(bindings.map((b) => t(measureLabelKey(b.category))))].join(", ");
  return (
    <ConfigRow icon={Thermometer} title={t("equipments.measure.title")} summary={summary}>
      <div className="space-y-3">
        {bindings.map((b) => (
          <MeasureRow key={b.id} equipmentId={equipment.id} binding={b} onUpdated={onUpdated} />
        ))}
      </div>
      <p className="text-caption text-text-tertiary mt-3">{t("equipments.measure.hint")}</p>
    </ConfigRow>
  );
}

function MeasureRow({
  equipmentId,
  binding,
  onUpdated,
}: {
  equipmentId: string;
  binding: DataBindingWithValue;
  onUpdated: () => void;
}) {
  const { t } = useTranslation();
  const selectId = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choices = measureChoices(binding.category) ?? [];

  const pick = async (category: DataCategory) => {
    setError(null);
    setSaving(true);
    try {
      await setDataBindingCategory(equipmentId, binding.id, category);
      onUpdated();
    } catch (err) {
      setError(apiErrorText(err, t));
    } finally {
      setSaving(false);
    }
  };

  // The kind of reading, whatever it was said to measure: « Température ».
  const label = getSensorCategoryLabel(choices[0] ?? binding.category, t);
  return (
    <div>
      <label htmlFor={selectId} className="block text-caption text-text-secondary mb-1">
        {`${label}, ${binding.deviceName}`}
      </label>
      <div className="flex items-center gap-2">
        <select
          id={selectId}
          value={binding.category}
          disabled={saving}
          onChange={(e) => void pick(e.target.value as DataCategory)}
          className="w-full max-w-xs px-3 py-2 text-small bg-surface border border-border rounded-sm text-text disabled:opacity-50"
        >
          {choices.map((c) => (
            <option key={c} value={c}>
              {t(measureLabelKey(c))}
            </option>
          ))}
        </select>
        {saving && <Loader2 size={12} className="animate-spin text-text-tertiary" />}
      </div>
      {error && <p className="text-caption text-error mt-1">{error}</p>}
    </div>
  );
}
