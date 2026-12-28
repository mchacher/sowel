import type { FastifyInstance } from "fastify";
import { DeviceError, type DeviceManager } from "../../devices/device-manager.js";
import { EquipmentError, type EquipmentManager } from "../../equipments/equipment-manager.js";
import { usableOrders } from "../../shared/binding-candidates.js";
import type { BatteryMonitor } from "../../devices/battery-monitor.js";
import type { Logger } from "../../core/logger.js";
import { maskPrivateReadings } from "../../shared/private-values.js";

// Input schema (issue #452). The old PUT rejected a body with neither `name`
// nor `zoneId` (`name === undefined && zoneId === undefined`), including a
// body-less request (`request.body ?? {}` -> {}). `anyOf` on the two fields
// reproduces that exactly: at least one must be present, and a null/absent body
// fails `type: object`. Values stay unconstrained (old passed them through),
// except the two booleans of spec 263.
const updateDeviceBodySchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    zoneId: { type: ["string", "null"] },
    measuresOnly: { type: "boolean" },
    removeOrderBindings: { type: "boolean" },
  },
  anyOf: [{ required: ["name"] }, { required: ["zoneId"] }, { required: ["measuresOnly"] }],
};

interface DevicesDeps {
  deviceManager: DeviceManager;
  equipmentManager: EquipmentManager;
  /** Spec 143 — absent in shadow mode, where the monitor does not run. */
  batteryMonitor?: BatteryMonitor;
  logger: Logger;
}

export function registerDeviceRoutes(app: FastifyInstance, deps: DevicesDeps): void {
  const { deviceManager, equipmentManager, batteryMonitor } = deps;

  // GET /api/v1/devices — List all devices with current data
  app.get("/api/v1/devices", async () => {
    return deviceManager
      .getAllWithData()
      .map((device) => ({ ...device, data: maskPrivateReadings(device.data) }));
  });

  // GET /api/v1/devices/battery-alerts — Active low-battery alerts (spec 143).
  // Static path: Fastify's router matches it ahead of /devices/:id.
  app.get("/api/v1/devices/battery-alerts", async () => {
    return batteryMonitor?.getActiveAlerts() ?? [];
  });

  // GET /api/v1/devices/:id — Get device with data and orders
  app.get<{ Params: { id: string } }>("/api/v1/devices/:id", async (request, reply) => {
    const device = deviceManager.getByIdWithDetails(request.params.id);
    if (!device) {
      return reply.code(404).send({ error: "Device not found" });
    }
    return { ...device, data: maskPrivateReadings(device.data) };
  });

  // PUT /api/v1/devices/:id — Update device (name, zoneId, measuresOnly)
  app.put<{
    Params: { id: string };
    Body: {
      name?: string;
      zoneId?: string | null;
      measuresOnly?: boolean;
      removeOrderBindings?: boolean;
    };
  }>(
    "/api/v1/devices/:id",
    { schema: { body: updateDeviceBodySchema } },
    async (request, reply) => {
      const { name, zoneId, measuresOnly, removeOrderBindings } = request.body;

      try {
        // Spec 263 — first, so that a refusal leaves the whole request unwritten.
        if (measuresOnly !== undefined) {
          const equipments = equipmentManager.setDeviceMeasuresOnly(
            request.params.id,
            measuresOnly,
            removeOrderBindings,
          );
          if (equipments.length > 0) {
            return reply
              .code(409)
              .send({ error: "Commands of this device are bound to equipments", equipments });
          }
        }
        const device = deviceManager.update(request.params.id, { name, zoneId });
        if (!device) {
          return reply.code(404).send({ error: "Device not found" });
        }
        return device;
      } catch (err) {
        // Spec 230 — an annex's device: 409 `Managed by the annex …`.
        if (err instanceof DeviceError || err instanceof EquipmentError) {
          return reply.code(err.status).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  // DELETE /api/v1/devices/:id — Remove device
  app.delete<{ Params: { id: string } }>("/api/v1/devices/:id", async (request, reply) => {
    try {
      const deleted = deviceManager.delete(request.params.id);
      if (!deleted) {
        return reply.code(404).send({ error: "Device not found" });
      }
      return reply.code(204).send();
    } catch (err) {
      if (err instanceof DeviceError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  // GET /api/v1/devices/suggest — Suggest compatible devices for an equipment type
  app.get<{ Querystring: { type?: string } }>("/api/v1/devices/suggest", async (request, reply) => {
    const eqType = request.query.type;
    if (!eqType) {
      return reply.code(400).send({ error: "Query parameter 'type' is required" });
    }

    const allDevices = deviceManager.getAllWithData();
    const suggestions: {
      device: { id: string; name: string; source: string };
      completeness: "complete" | "state_only" | "command_only";
      stateKeys: string[];
      commandKeys: string[];
    }[] = [];

    for (const device of allDevices) {
      const stateKeys = device.data.map((d) => d.key);
      const commandKeys = usableOrders(device).map((o) => o.key);

      if (eqType === "gate") {
        // Gate needs at least state or command capability
        if (stateKeys.length === 0 && commandKeys.length === 0) continue;

        let completeness: "complete" | "state_only" | "command_only";
        if (stateKeys.length > 0 && commandKeys.length > 0) {
          completeness = "complete";
        } else if (stateKeys.length > 0) {
          completeness = "state_only";
        } else {
          completeness = "command_only";
        }

        suggestions.push({
          device: { id: device.id, name: device.name, source: device.source },
          completeness,
          stateKeys,
          commandKeys,
        });
      }
    }

    // Sort: complete first, then state_only, then command_only
    const order = { complete: 0, state_only: 1, command_only: 2 };
    suggestions.sort((a, b) => order[a.completeness] - order[b.completeness]);

    return suggestions;
  });

  // GET /api/v1/devices/:id/raw — Get raw zigbee2mqtt expose data
  app.get<{ Params: { id: string } }>("/api/v1/devices/:id/raw", async (request, reply) => {
    const device = deviceManager.getById(request.params.id);
    if (!device) {
      return reply.code(404).send({ error: "Device not found" });
    }

    const rawExpose = deviceManager.getRawExpose(request.params.id);
    return {
      deviceId: device.id,
      name: device.name,
      sourceDeviceId: device.sourceDeviceId,
      expose: rawExpose,
    };
  });
}
