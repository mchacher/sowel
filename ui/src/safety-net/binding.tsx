// ============================================================
// The equipment safety net: what the interface binds
//
// Read in the requests it sends. A creation is one request, that names the
// devices and the channels: the server binds them with the plan of `src/shared`,
// and the core's test of the net sends this same request to it.
// ============================================================

import { expect, vi } from "vitest";
import {
  type Bindings,
  deviceNames,
  deviceView,
  formatLine,
} from "../../../src/test-helpers/safety-net/view";
import type { NetCase } from "../../../src/test-helpers/safety-net/cases";
import * as api from "../api";
import { computeBindingCandidates } from "../lib/binding-candidates";
import { computeBindingPlan } from "../components/equipments/bindingUtils";
import { createFromForm } from "../components/equipments/create-from-form";
import { MissingBindingsModal } from "../components/equipments/MissingBindingsModal";
import { act, cleanup, fireEvent, render, screen } from "../test-utils";
import type { EquipmentWithDetails } from "../types";

const lineOf = (kind: keyof Bindings, sourceId: string, alias: string): string => {
  const [device, , key] = sourceId.split("/");
  const point = deviceView(device)[kind].find((p) => p.key === key);
  return formatLine({ alias, device, key, declared: point?.category });
};

/** The bindings asked for while `ask` ran, in the notation of the tables. */
async function requested(
  ask: () => Promise<unknown>,
  measuresOnly: readonly string[] = [],
): Promise<Bindings> {
  const asked = { data: [] as string[], orders: [] as string[] };
  const note = (kind: keyof typeof asked, sourceId: string, alias: string) =>
    asked[kind].push(lineOf(kind, sourceId, alias));
  vi.mocked(api.getDevice).mockImplementation(async (id) =>
    deviceView(id, "on", measuresOnly.includes(id)),
  );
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

/** The creation form, once its devices and their channel are chosen: its one request, as the server binds it. */
export const boundByForm = async ({ name, type, devices, pick }: NetCase): Promise<Bindings> => {
  const chosen = deviceNames(devices).map((id) => deviceView(id));
  const channels = Object.fromEntries(
    chosen
      .filter((d) => computeBindingCandidates(type, d.data, d.orders).some((c) => c.id === pick))
      .map((d) => [d.id, pick!]),
  );
  const deviceIds = chosen.map((d) => d.id);
  vi.mocked(api.createEquipment)
    .mockReset()
    .mockResolvedValue({ id: name } as never);
  const beside = await requested(() =>
    createFromForm({
      name,
      type,
      zoneId: "room",
      selectedDeviceIds: deviceIds,
      candidateByDevice: channels,
    }),
  );
  expect(beside).toEqual({ data: [], orders: [] });
  expect(vi.mocked(api.createEquipment).mock.calls).toEqual([
    [{ name, type, zoneId: "room", deviceIds, channels }],
  ]);
  const lines = (kind: "data" | "order") =>
    computeBindingPlan(chosen, type, { candidateByDevice: channels })
      .filter((p) => p.kind === kind)
      .map((p) => lineOf(kind === "data" ? "data" : "orders", p.sourceId, p.alias))
      .sort();
  return { data: lines("data"), orders: lines("order") };
};

/** « New bindings available » on the equipment's page, everything it offers accepted. */
export const boundByOffer = (
  equipment: EquipmentWithDetails,
  measuresOnly?: readonly string[],
): Promise<Bindings> =>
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
  }, measuresOnly);
