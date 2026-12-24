import { isMonitoringOff } from "../lib/cameras";
import { forgetCameraPicture } from "../lib/camera-pictures";
import { create } from "zustand";
import type { Equipment, EquipmentType, EquipmentStatus, EquipmentWithDetails } from "../types";
import {
  getEquipments,
  createEquipment as apiCreateEquipment,
  updateEquipment as apiUpdateEquipment,
  deleteEquipment as apiDeleteEquipment,
  executeEquipmentOrder as apiExecuteOrder,
  addDataBinding as apiAddDataBinding,
  removeDataBinding as apiRemoveDataBinding,
  addOrderBinding as apiAddOrderBinding,
  removeOrderBinding as apiRemoveOrderBinding,
} from "../api";
import { useOrderTiming } from "./useOrderTiming";
import { coalesceCalls } from "../lib/coalesce-calls";
import { apiErrorText } from "../lib/api-error";

interface EquipmentsState {
  equipments: EquipmentWithDetails[];
  loading: boolean;
  error: string | null;

  // Actions
  fetchEquipments: () => Promise<void>;
  createEquipment: (data: {
    name: string;
    type: EquipmentType;
    zoneId: string;
    icon?: string;
    description?: string;
  }) => Promise<Equipment>;
  updateEquipment: (
    id: string,
    updates: {
      name?: string;
      type?: EquipmentType;
      zoneId?: string;
      icon?: string | null;
      description?: string | null;
      enabled?: boolean;
    },
  ) => Promise<void>;
  deleteEquipment: (id: string) => Promise<void>;
  executeOrder: (equipmentId: string, alias: string, value: unknown) => Promise<void>;
  addDataBinding: (equipmentId: string, deviceDataId: string, alias: string) => Promise<void>;
  removeDataBinding: (equipmentId: string, bindingId: string) => Promise<void>;
  addOrderBinding: (equipmentId: string, deviceOrderId: string, alias: string) => Promise<void>;
  removeOrderBinding: (equipmentId: string, bindingId: string) => Promise<void>;

  // WebSocket handlers
  handleEquipmentCreated: () => void;
  handleEquipmentUpdated: () => void;
  handleEquipmentRemoved: () => void;
  handleEquipmentDataChanged: (equipmentId: string, alias: string, value: unknown) => void;
  handleEquipmentStatusChanged: (equipmentId: string, newStatus: EquipmentStatus) => void;
  handleCameraDetection: (dataId: string, value: unknown, at: string) => void;
}

/** Equipment WS events arrive in batches — one refetch per batch, not one per event. */
const refetchEquipments = coalesceCalls(() => {
  void useEquipments.getState().fetchEquipments();
}, 1000);

export const useEquipments = create<EquipmentsState>((set, get) => ({
  equipments: [],
  loading: false,
  error: null,

  fetchEquipments: async () => {
    set({ loading: true, error: null });
    try {
      const equipments = await getEquipments();
      set({ equipments, loading: false });
      // A cut missed while the app was away.
      for (const e of equipments) if (isMonitoringOff(e)) forgetCameraPicture(e.id);
    } catch (err) {
      set({
        loading: false,
        error: apiErrorText(err),
      });
    }
  },

  createEquipment: async (data) => {
    const equipment = await apiCreateEquipment(data);
    await get().fetchEquipments();
    return equipment;
  },

  updateEquipment: async (id, updates) => {
    await apiUpdateEquipment(id, updates);
    await get().fetchEquipments();
  },

  deleteEquipment: async (id) => {
    await apiDeleteEquipment(id);
    await get().fetchEquipments();
  },

  executeOrder: async (equipmentId, alias, value) => {
    useOrderTiming.getState().markSent(equipmentId, alias);
    await apiExecuteOrder(equipmentId, alias, value);
  },

  addDataBinding: async (equipmentId, deviceDataId, alias) => {
    await apiAddDataBinding(equipmentId, { deviceDataId, alias });
    await get().fetchEquipments();
  },

  removeDataBinding: async (equipmentId, bindingId) => {
    await apiRemoveDataBinding(equipmentId, bindingId);
    await get().fetchEquipments();
  },

  addOrderBinding: async (equipmentId, deviceOrderId, alias) => {
    await apiAddOrderBinding(equipmentId, { deviceOrderId, alias });
    await get().fetchEquipments();
  },

  removeOrderBinding: async (equipmentId, bindingId) => {
    await apiRemoveOrderBinding(equipmentId, bindingId);
    await get().fetchEquipments();
  },

  // WebSocket handlers
  handleEquipmentCreated: () => {
    refetchEquipments();
  },
  handleEquipmentUpdated: () => {
    refetchEquipments();
  },
  handleEquipmentRemoved: () => {
    refetchEquipments();
  },
  // Spec 251: a detection needs no binding, so no equipment event tells of it.
  handleCameraDetection: (dataId, value, at) => {
    if (typeof value !== "string") return;
    const seen = (eq: EquipmentWithDetails) => eq.cameraDetection?.dataId === dataId;
    if (!get().equipments.some(seen)) return;
    set((state) => ({
      equipments: state.equipments.map((eq) =>
        eq.cameraDetection && seen(eq)
          ? { ...eq, cameraDetection: { ...eq.cameraDetection, last: { value, at } } }
          : eq,
      ),
    }));
  },

  handleEquipmentDataChanged: (equipmentId, alias, value) => {
    useOrderTiming.getState().markReceived(equipmentId, alias);
    // Spec 253: a camera's monitoring is turned off, whatever the page shown.
    if (
      value === false &&
      get()
        .equipments.find((eq) => eq.id === equipmentId)
        ?.dataBindings.some((b) => b.alias === alias && b.category === "camera_monitoring")
    ) {
      forgetCameraPicture(equipmentId);
    }
    const now = new Date().toISOString();
    set((state) => ({
      equipments: state.equipments.map((eq) => {
        if (eq.id !== equipmentId) return eq;

        // Check if alias matches a data binding
        const hasBinding = eq.dataBindings.some((db) => db.alias === alias);

        if (hasBinding) {
          return {
            ...eq,
            dataBindings: eq.dataBindings.map((db) => {
              if (db.alias !== alias) return db;
              const valueChanged =
                JSON.stringify(db.value) !== JSON.stringify(value) || db.category === "action";
              return {
                ...db,
                value,
                lastUpdated: now,
                lastChanged: valueChanged ? now : db.lastChanged,
              };
            }),
          };
        }

        // No binding found — update computedData (e.g. energy cumuls from EnergyAggregator)
        const existing = eq.computedData ?? [];
        const idx = existing.findIndex((c) => c.alias === alias);
        const entry = {
          alias,
          value,
          lastUpdated: now,
          unit: idx >= 0 ? existing[idx].unit : undefined,
          category: idx >= 0 ? existing[idx].category : undefined,
        };
        const updated =
          idx >= 0
            ? existing.map((c, i) => (i === idx ? { ...c, value, lastUpdated: now } : c))
            : [...existing, entry];
        return { ...eq, computedData: updated };
      }),
    }));
  },
  handleEquipmentStatusChanged: (equipmentId, newStatus) => {
    // Spec 116: refetch when status changes — statusReason needs the full
    // server-side derivation (offlineDevices, staleBindings, offlineSince).
    // Coalesced: an integration coming back online flips every equipment at once.
    refetchEquipments();
    // Optimistic local update for instant badge feedback while the fetch
    // is in flight (~100ms RTT on LAN).
    set((state) => ({
      equipments: state.equipments.map((eq) =>
        eq.id === equipmentId ? { ...eq, status: newStatus } : eq,
      ),
    }));
  },
}));
