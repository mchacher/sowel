// ============================================================
// The equipment safety net: what the interface binds
//
// Read in the requests it sends, not in the plan it computes: the plan may move
// without this file knowing.
// ============================================================

import { vi } from "vitest";
import {
  type Bindings,
  deviceNames,
  deviceView,
  formatLine,
} from "../../../src/test-helpers/safety-net/view";
import type { NetCase } from "../../../src/test-helpers/safety-net/cases";
import * as api from "../api";
import { autoCreateBindings } from "../components/equipments/bindingUtils";
import { MissingBindingsModal } from "../components/equipments/MissingBindingsModal";
import { act, cleanup, fireEvent, render, screen } from "../test-utils";
import type { EquipmentWithDetails } from "../types";

/** The bindings asked for while `ask` ran, in the notation of the tables. */
async function requested(ask: () => Promise<unknown>): Promise<Bindings> {
  const asked = { data: [] as string[], orders: [] as string[] };
  const note = (kind: keyof typeof asked, sourceId: string, alias: string) => {
    const [device, , key] = sourceId.split("/");
    const point = deviceView(device)[kind].find((p) => p.key === key);
    asked[kind].push(formatLine({ alias, device, key, declared: point?.category }));
  };
  vi.mocked(api.getDevice).mockImplementation(async (id) => deviceView(id));
  vi.mocked(api.addDataBinding).mockImplementation(async (_id, { deviceDataId, alias }) => {
    note("data", deviceDataId, alias);
    return undefined as never;
  });
  vi.mocked(api.addOrderBinding).mockImplementation(async (_id, { deviceOrderId, alias }) => {
    note("orders", deviceOrderId, alias);
    return undefined as never;
  });
  await ask();
  return { data: asked.data.sort(), orders: asked.orders.sort() };
}

/** The creation form, once its devices and their channel are chosen. */
export const boundByForm = ({ name, type, devices, pick }: NetCase): Promise<Bindings> => {
  const ids = deviceNames(devices);
  const channel = pick ? Object.fromEntries(ids.map((id) => [id, pick])) : undefined;
  return requested(() => autoCreateBindings(name, ids, type, channel));
};

/** « New bindings available » on the equipment's page, everything it offers accepted. */
export const boundByOffer = (equipment: EquipmentWithDetails): Promise<Bindings> =>
  requested(async () => {
    render(
      <MissingBindingsModal
        equipmentId={equipment.id}
        equipmentType={equipment.type}
        dataBindings={equipment.dataBindings}
        orderBindings={equipment.orderBindings}
        onClose={() => {}}
        onAdded={() => {}}
      />,
    );
    await act(async () => {});
    const buttons = screen.getAllByRole("button");
    fireEvent.click(buttons[buttons.length - 1]);
    await act(async () => {});
    cleanup();
  });
