import type { TFunction } from "i18next";
import type { ServiceCatalogItem, ServiceInstanceView } from "../../types";
import { newQuestions } from "../../lib/service-form";
import { serviceErrorText } from "../../lib/service-text";
import { useServices } from "../../store/useServices";
import { serviceKey, useUpdates } from "../../store/useUpdates";

/** Whether the new version has something to ask: the page of the service does. */
export function asksOnUpdate(
  instance: ServiceInstanceView,
  catalog: ServiceCatalogItem[],
): boolean {
  const service = catalog.find((s) => s.id === instance.serviceId);
  const asks = service && newQuestions(service, instance);
  return asks !== undefined && asks.inputs.length + asks.requires.length > 0;
}

/** Updates a service to the end, as the list and its page show it. */
export async function runServiceUpdate({ id }: ServiceInstanceView, t: TFunction) {
  const { set } = useUpdates.getState();
  set(serviceKey(id), "busy");
  try {
    const ok = await useServices.getState().updateToEnd(id);
    set(serviceKey(id), ok ? null : { error: null });
    return ok;
  } catch (err) {
    set(serviceKey(id), { error: serviceErrorText(err, t) });
    return false;
  }
}
