import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { EquipmentWithDetails } from "../../types";
import { apiErrorText } from "../../lib/api-error";
import { useAnnexOrders } from "../annexes/useAnnexOrders";
import { useCameraMonitoring, type CameraMonitoring } from "./useCameraMonitoring";

/** A camera's monitoring switch on a card or a tile, with what to say when it fails. */
export function useCameraSwitch(
  camera: EquipmentWithDetails,
  onExecuteOrder: (equipmentId: string, alias: string, value: unknown) => Promise<void>,
): { state: CameraMonitoring; canSwitch: boolean; note: string | null } {
  const { t } = useTranslation();
  const annexOrders = useAnnexOrders(camera, (alias, value) =>
    onExecuteOrder(camera.id, alias, value),
  );
  const [failure, setFailure] = useState<string | null>(null);
  const reported = camera.dataBindings.find((b) => b.category === "camera_monitoring");
  const order = camera.orderBindings.find((o) => o.category === "set_camera_monitoring");

  const state = useCameraMonitoring(reported?.value, async (on) => {
    if (!order) return;
    setFailure(null);
    try {
      await annexOrders.exec(order.alias, on);
    } catch (err) {
      setFailure(apiErrorText(err, t));
      throw err;
    }
  });
  return {
    state,
    canSwitch: order !== undefined,
    // An annex's camera words its own refusals (spec 230).
    note:
      (camera.annexId ? annexOrders.note : failure) ??
      (state.unconfirmed ? t("cameras.monitoring.unconfirmed") : null),
  };
}
