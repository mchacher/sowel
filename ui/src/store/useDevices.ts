import { create } from "zustand";
import type { Device, DeviceData, DeviceStatus } from "../types";
import { getDevices, updateDevice, type DeviceWithData } from "../api";
import { apiErrorText } from "../lib/api-error";

interface DevicesState {
  /** All devices indexed by id */
  devices: Record<string, Device>;
  /** Device data arrays indexed by deviceId */
  deviceData: Record<string, DeviceData[]>;
  /** Loading state for initial fetch */
  loading: boolean;
  /** Error message if fetch failed */
  error: string | null;

  // Actions
  fetchDevices: () => Promise<void>;
  /** Shows a discovered device at once, then reads its data, which the event does not carry. */
  addDevice: (device: Device) => void;
  removeDevice: (deviceId: string) => void;
  updateDeviceStatus: (deviceId: string, status: DeviceStatus) => void;
  updateDeviceDataValue: (deviceId: string, key: string, value: unknown, timestamp: string) => void;
  updateDeviceHeartbeat: (deviceId: string, timestamp: string) => void;
  updateDeviceName: (deviceId: string, name: string) => Promise<void>;
  /** Spec 263 — refused with the equipments using its commands, unless their removal is confirmed. */
  setMeasuresOnly: (deviceId: string, on: boolean, removeOrderBindings?: boolean) => Promise<void>;
}

/** One read for a burst of discoveries. */
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

export const useDevices = create<DevicesState>((set, get) => ({
  devices: {},
  deviceData: {},
  loading: false,
  error: null,

  fetchDevices: async () => {
    set({ loading: true, error: null });
    try {
      const result: DeviceWithData[] = await getDevices();
      const devices: Record<string, Device> = {};
      const deviceData: Record<string, DeviceData[]> = {};

      for (const d of result) {
        const { data, ...device } = d;
        devices[device.id] = device;
        deviceData[device.id] = data;
      }

      set({ devices, deviceData, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: apiErrorText(err),
      });
    }
  },

  addDevice: (device) => {
    set((state) => ({
      devices: { ...state.devices, [device.id]: device },
      deviceData: { ...state.deviceData, [device.id]: state.deviceData[device.id] ?? [] },
    }));
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void get().fetchDevices();
    }, 400);
  },

  removeDevice: (deviceId) => {
    set((state) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { [deviceId]: _removed, ...devices } = state.devices;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { [deviceId]: _removedData, ...deviceData } = state.deviceData;
      return { devices, deviceData };
    });
  },

  updateDeviceStatus: (deviceId, status) => {
    set((state) => {
      const device = state.devices[deviceId];
      if (!device) return state;
      const now = new Date().toISOString();
      return {
        devices: {
          ...state.devices,
          [deviceId]: { ...device, status, lastSeen: now, updatedAt: now },
        },
      };
    });
  },

  updateDeviceDataValue: (deviceId, key, value, timestamp) => {
    set((state) => {
      const dataArr = state.deviceData[deviceId];
      if (!dataArr) return state;

      const updated = dataArr.map((d) =>
        d.key === key ? { ...d, value, lastUpdated: timestamp } : d,
      );

      // Also update device lastSeen
      const device = state.devices[deviceId];
      const devices = device
        ? { ...state.devices, [deviceId]: { ...device, lastSeen: timestamp } }
        : state.devices;

      return { devices, deviceData: { ...state.deviceData, [deviceId]: updated } };
    });
  },

  updateDeviceHeartbeat: (deviceId, timestamp) => {
    set((state) => {
      const device = state.devices[deviceId];
      if (!device) return state;
      return {
        devices: { ...state.devices, [deviceId]: { ...device, lastSeen: timestamp } },
      };
    });
  },

  setMeasuresOnly: async (deviceId, on, removeOrderBindings) => {
    await updateDevice(deviceId, {
      measuresOnly: on,
      ...(removeOrderBindings ? { removeOrderBindings } : {}),
    });
    set((s) => {
      const device = s.devices[deviceId];
      if (!device) return s;
      return { devices: { ...s.devices, [deviceId]: { ...device, measuresOnly: on } } };
    });
  },

  updateDeviceName: async (deviceId, name) => {
    const state = get();
    const device = state.devices[deviceId];
    if (!device) return;

    // Optimistic update
    set({
      devices: { ...state.devices, [deviceId]: { ...device, name } },
    });

    try {
      await updateDevice(deviceId, { name });
    } catch (err) {
      // Revert on failure, and hand the caller the original error: its status is what
      // tells a busy server from a refused name (#1124).
      set((s) => ({
        devices: { ...s.devices, [deviceId]: device },
      }));
      throw err;
    }
  },
}));
