import "../../i18n/equipment";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, ScanEye } from "lucide-react";
import { executeEquipmentOrder } from "../../api";
import type { EquipmentWithDetails } from "../../types";
import { ConfigRow } from "./ConfigRow";
import { findDataByCategory, findOrderByCategory } from "./bindingUtils";
import { SegmentedControl } from "../ui/SegmentedControl";
import { apiErrorText } from "../../lib/api-error";
import {
  KNOWN_SENSITIVITY_VALUES,
  reportedSensitivity,
  sensitivityRowState,
} from "../../lib/motion-sensitivity";

/**
 * Spec 234 — a motion sensor's detection sensitivity, in the Configuration card.
 * The caller mounts it when the equipment carries a `set_motion_sensitivity`
 * order. A battery sensor takes the order at its next wake-up (the z2m plugin
 * keeps it until then), so the pick shows « En attente du capteur » until the
 * bound `motion_sensitivity` data reports it. The wait lives in the page only.
 */
export function MotionSensitivityPanel({ equipment }: { equipment: EquipmentWithDetails }) {
  const { t } = useTranslation();
  const [requested, setRequested] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const order = findOrderByCategory(equipment.orderBindings, ["set_motion_sensitivity"]);
  const data = findDataByCategory(equipment.dataBindings, ["motion_sensitivity"]);
  const reported = reportedSensitivity(data?.value);
  // Once the sensor reports the pick, the wait is over: from then on the row
  // follows the reported value, whoever changes it next.
  useEffect(() => {
    if (requested !== null && requested === reported) setRequested(null);
  }, [requested, reported]);
  if (!order) return null;

  const state = sensitivityRowState(requested, reported);
  const label = (value: string) =>
    KNOWN_SENSITIVITY_VALUES.includes(value)
      ? t(`equipments.motionSensitivity.value.${value}`)
      : value;
  const values = order.enumValues ?? [...KNOWN_SENSITIVITY_VALUES];

  const pick = async (value: string) => {
    // A failed pick leaves the earlier one waiting in the plugin: keep showing it.
    const previous = requested;
    setError(null);
    setRequested(value);
    setSending(true);
    try {
      await executeEquipmentOrder(equipment.id, order.alias, value);
    } catch (err) {
      setRequested(previous);
      setError(apiErrorText(err, t));
    } finally {
      setSending(false);
    }
  };

  const summary =
    state.summary === "waiting"
      ? t("equipments.motionSensitivity.waiting")
      : state.summary === "unknown"
        ? t("equipments.motionSensitivity.unknown")
        : label(state.selected ?? "");

  return (
    <ConfigRow icon={ScanEye} title={t("equipments.motionSensitivity.title")} summary={summary}>
      <div className="flex items-center gap-2">
        <SegmentedControl
          options={values.map((v) => ({ value: v, label: label(v) }))}
          value={state.selected ?? ""}
          onChange={(v) => void pick(v)}
          label={t("equipments.motionSensitivity.title")}
          disabled={sending || !equipment.enabled}
          fill
        />
        {sending && <Loader2 size={12} className="animate-spin text-text-tertiary" />}
      </div>
      {state.waiting && (
        <p className="text-caption text-text-secondary mt-2">
          {reported === null
            ? t("equipments.motionSensitivity.waiting")
            : t("equipments.motionSensitivity.waitingFrom", { value: label(reported) })}
        </p>
      )}
      <p className="text-caption text-text-tertiary mt-2">
        {t("equipments.motionSensitivity.hint")}
      </p>
      {error && <p className="text-caption text-error mt-2">{error}</p>}
    </ConfigRow>
  );
}
