import type { FastifyInstance } from "fastify";
import type { Logger } from "../../core/logger.js";
import { HistoryWriter } from "../../history/history-writer.js";
import {
  queryHistory,
  queryHistorizedAliases,
  querySparkline,
  queryZoneSparkline,
} from "../../history/history-query.js";
import type { EquipmentManager } from "../../equipments/equipment-manager.js";
import { RECIPE_OUTPUT_BINDING_PREFIX } from "../../equipments/recipe-outputs.js";
import type { InfluxClient } from "../../core/influx-client.js";
import type { EventBus } from "../../core/event-bus.js";
import type { DataCategory } from "../../shared/types.js";

export function registerHistoryRoutes(
  app: FastifyInstance,
  deps: {
    historyWriter: HistoryWriter;
    influxClient: InfluxClient;
    equipmentManager: EquipmentManager;
    eventBus: EventBus;
    logger: Logger;
  },
) {
  const { historyWriter, influxClient, equipmentManager, eventBus, logger: parentLogger } = deps;
  const logger = parentLogger.child({ module: "history-routes" });

  // ============================================================
  // GET /api/v1/history/status
  // ============================================================

  app.get("/api/v1/history/status", async () => {
    return {
      configured: true,
      connected: influxClient.isConnected(),
      enabled: true,
      historizedBindings: historyWriter.getHistorizedCount(),
      stats: influxClient.getStats(),
    };
  });

  // ============================================================
  // GET /api/v1/history/retention — retention & downsampling status
  // ============================================================

  app.get("/api/v1/history/retention", async () => {
    if (!influxClient.isConnected()) {
      return {
        buckets: { raw: null, hourly: null, daily: null },
        tasks: { hourly: null, daily: null },
        setupComplete: false,
      };
    }
    return influxClient.getRetentionStatus();
  });

  // ============================================================
  // GET /api/v1/history/bindings/:equipmentId
  // ============================================================

  app.get<{ Params: { equipmentId: string } }>(
    "/api/v1/history/bindings/:equipmentId",
    async (req, reply) => {
      const { equipmentId } = req.params;
      const equipment = equipmentManager.getById(equipmentId);
      if (!equipment) {
        return reply.status(404).send({ error: "Equipment not found" });
      }

      const bindings = equipmentManager.getDataBindingsWithValues(equipmentId);
      // Virtual bindings stay hidden (gate, cover), except data a recipe
      // publishes (spec 214): historized, listed, not toggleable.
      const result = bindings
        .filter(
          (b) => !b.id.startsWith("virtual:") || b.id.startsWith(RECIPE_OUTPUT_BINDING_PREFIX),
        )
        .map((b) => {
          const virtual = b.id.startsWith("virtual:");
          return {
            bindingId: b.id,
            alias: b.alias,
            category: b.category,
            deviceName: b.deviceName,
            type: b.type,
            historize: b.historize ?? null,
            effectiveOn:
              virtual ||
              HistoryWriter.resolveHistorize(
                b.historize ?? null,
                b.alias,
                b.category as DataCategory,
              ),
            ...(virtual && { virtual: true }),
            ...(b.enumValues && { enumValues: b.enumValues }),
          };
        });

      return result;
    },
  );

  // ============================================================
  // PUT /api/v1/history/bindings/:equipmentId/:bindingId
  // ============================================================

  app.put<{
    Params: { equipmentId: string; bindingId: string };
    Body: { historize: number | null };
  }>("/api/v1/history/bindings/:equipmentId/:bindingId", async (req, reply) => {
    const { equipmentId, bindingId } = req.params;
    const { historize } = req.body as { historize: number | null };

    const equipment = equipmentManager.getById(equipmentId);
    if (!equipment) {
      return reply.status(404).send({ error: "Equipment not found" });
    }

    // Spec 230 (open point 1) — a mirrored equipment's settings stay at their defaults.
    if (equipment.annexId) {
      try {
        equipmentManager.refuseIfMirrored(equipmentId);
      } catch (err) {
        const e = err as { status?: number; message?: string };
        return reply.status(e.status ?? 409).send({ error: e.message });
      }
    }

    // Validate historize value
    if (historize !== null && historize !== 0 && historize !== 1) {
      return reply.status(400).send({ error: "historize must be null, 0, or 1" });
    }

    try {
      equipmentManager.setHistorize(bindingId, historize);
    } catch (err) {
      logger.error({ err, bindingId }, "Failed to update historize flag");
      return reply.status(500).send({ error: "Failed to update historize flag" });
    }

    // Notify system so history writer refreshes its cache
    eventBus.emit({ type: "equipment.updated", equipment });

    return { success: true };
  });

  // ============================================================
  // GET /api/v1/history/sparkline/zone/:zoneId/:category — zone-level 24h sparkline
  // ============================================================

  app.get<{ Params: { zoneId: string; category: string } }>(
    "/api/v1/history/sparkline/zone/:zoneId/:category",
    async (req) => {
      const { zoneId, category } = req.params;

      const influx = influxClient;
      if (!influx.isConnected()) {
        return { values: [] };
      }

      const values = await queryZoneSparkline(influx, { zoneId, category }, logger);
      return { values };
    },
  );

  // ============================================================
  // GET /api/v1/history/sparkline/:equipmentId/:alias — lightweight 24h sparkline data
  // ============================================================

  app.get<{ Params: { equipmentId: string; alias: string } }>(
    "/api/v1/history/sparkline/:equipmentId/:alias",
    async (req, reply) => {
      const { equipmentId, alias } = req.params;

      const equipment = equipmentManager.getById(equipmentId);
      if (!equipment) {
        return reply.status(404).send({ error: "Equipment not found" });
      }

      const influx = influxClient;
      if (!influx.isConnected()) {
        return { values: [] };
      }

      const values = await querySparkline(influx, { equipmentId, alias }, logger);
      return { values };
    },
  );

  // ============================================================
  // GET /api/v1/history/:equipmentId — list historized aliases
  // ============================================================

  app.get<{ Params: { equipmentId: string } }>(
    "/api/v1/history/:equipmentId",
    async (req, reply) => {
      const { equipmentId } = req.params;
      const equipment = equipmentManager.getById(equipmentId);
      if (!equipment) {
        return reply.status(404).send({ error: "Equipment not found" });
      }

      const influx = influxClient;
      if (!influx.isConnected()) {
        return { aliases: [] };
      }

      const aliases = await queryHistorizedAliases(influx, equipmentId, logger);
      return { aliases };
    },
  );

  // ============================================================
  // GET /api/v1/history/:equipmentId/:alias — query time-series data
  // ============================================================

  app.get<{
    Params: { equipmentId: string; alias: string };
    Querystring: { from?: string; to?: string; aggregation?: string };
  }>("/api/v1/history/:equipmentId/:alias", async (req, reply) => {
    const { equipmentId, alias } = req.params;
    const { from, to, aggregation } = req.query;

    const equipment = equipmentManager.getById(equipmentId);
    if (!equipment) {
      return reply.status(404).send({ error: "Equipment not found" });
    }

    const influx = influxClient;
    if (!influx.isConnected()) {
      return { points: [], resolution: "raw" };
    }

    // Validate aggregation parameter
    const validAggregations = ["raw", "1h", "1d", "auto"];
    if (aggregation && !validAggregations.includes(aggregation)) {
      return reply
        .status(400)
        .send({ error: "Invalid aggregation. Must be: raw, 1h, 1d, or auto" });
    }

    // Look up binding type for proper aggregation strategy
    const bindings = equipmentManager.getDataBindingsWithValues(equipmentId);
    const binding = bindings.find((b) => b.alias === alias);
    const dataType = binding?.type ?? "number";
    const category = binding?.category;

    const result = await queryHistory(
      influx,
      {
        equipmentId,
        alias,
        from: from ?? "-24h",
        to,
        aggregation: (aggregation as "raw" | "1h" | "1d" | "auto") ?? "auto",
        dataType,
        category,
      },
      logger,
    );

    return { ...result, dataType, category };
  });

  logger.debug("History routes registered");
}
