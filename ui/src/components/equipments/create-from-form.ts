import { updateEquipment } from "../../api";
import { useEquipments } from "../../store/useEquipments";
import type { EquipmentFormData } from "./EquipmentForm";

/**
 * What the form creates, in one request (spec 267): the server binds the devices
 * chosen, or creates nothing and says why.
 */
export async function createFromForm({
  selectedDeviceIds: deviceIds,
  candidateByDevice: channels = {},
  notifyDetections,
  ...data
}: EquipmentFormData): Promise<void> {
  const { createEquipment, fetchEquipments } = useEquipments.getState();
  const equipment = await createEquipment({
    ...data,
    ...(deviceIds.length > 0 && { deviceIds, channels }),
  });
  if (!notifyDetections) return;
  // The camera exists by now: a failure here must not keep the form open, a
  // second press would create another one. Its page has the switch.
  await updateEquipment(equipment.id, { cameraNotify: {} }).catch(() => {});
  await fetchEquipments();
}
