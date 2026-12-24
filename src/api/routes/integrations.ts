import type { FastifyInstance } from "fastify";
import type { Logger } from "../../core/logger.js";
import {
  PAIRING_MAX_S,
  pairingStateOf,
  type IntegrationRegistry,
  type PairingControl,
} from "../../integrations/integration-registry.js";
import type { SettingsManager } from "../../core/settings-manager.js";
import type { DeviceManager } from "../../devices/device-manager.js";
import type { PluginLoader } from "../../plugins/plugin-loader.js";
import type {
  ServiceState,
  ConnectionInfo,
  IntegrationSettingDef,
  IntegrationStatus,
  PluginManifest,
} from "../../shared/types.js";
import type { ServiceWiring } from "../../services/service-wiring.js";
import { SOLITE_INTEGRATION_ID } from "../../shared/annex-ownership.js";

interface PairingBody {
  seconds?: number;
  network?: string;
}
const PAIRING_BODY = {
  type: ["object", "null"],
  additionalProperties: false,
  properties: {
    seconds: { type: "integer", minimum: 1, maximum: PAIRING_MAX_S },
    network: { type: "string", minLength: 1, maxLength: 200 },
  },
} as const;

interface IntegrationsDeps {
  integrationRegistry: IntegrationRegistry;
  settingsManager: SettingsManager;
  deviceManager: DeviceManager;
  pluginLoader?: PluginLoader;
  /** Spec 230 — how many annexes are attached; the core `solite` line shows only then. */
  annexCount?: () => number;
  /** Spec 243 — how the Connections page presents an installed integration. */
  resolveConnection?: (manifest: PluginManifest) => ConnectionInfo | undefined;
  /** Spec 243 — where an integration takes what it requires, and what is wrong there. */
  serviceWiring?: Pick<ServiceWiring, "sources" | "diagnoseAll">;
  logger: Logger;
}

/** States a service leaves by itself. */
const PASSING_STATES: ReadonlySet<ServiceState> = new Set(["installing", "starting", "updating"]);

export function registerIntegrationRoutes(app: FastifyInstance, deps: IntegrationsDeps): void {
  const {
    integrationRegistry,
    settingsManager,
    deviceManager,
    pluginLoader,
    annexCount,
    resolveConnection,
    serviceWiring,
    logger: parentLogger,
  } = deps;
  const logger = parentLogger.child({ module: "integration-routes" });

  // GET /api/v1/integrations — List all integrations with status
  app.get("/api/v1/integrations", async (request, reply) => {
    if (!request.auth || request.auth.role !== "admin") {
      return reply.code(403).send({ error: "Admin access required" });
    }

    const allDevices = deviceManager.getAll();
    const loadedById = new Map(integrationRegistry.getAllInfo().map((i) => [i.id, i]));

    // List sources:
    //   - integrationRegistry.getAllInfo() returns only ENABLED, currently
    //     loaded plugins (with their full IntegrationPlugin runtime API).
    //   - pluginLoader.getInstalled() returns every installed integration
    //     plugin, including disabled ones (read from the plugins SQLite
    //     table via PackageManager).
    //
    // We list every installed integration so a disabled MCZ Maestro stays
    // visible on the Integrations page (with an "Activer" action), instead
    // of disappearing into the admin-only Plugins page.
    const installed = pluginLoader
      ? pluginLoader.getInstalled().filter((p) => p.manifest.type === "integration")
      : [];

    const enrichSettingValues = (settings: IntegrationSettingDef[], id: string) =>
      Object.fromEntries(
        settings.map((s) => {
          const fullKey = `integration.${id}.${s.key}`;
          const value = settingsManager.get(fullKey);
          return [s.key, s.type === "password" && value ? "••••••••" : (value ?? "")];
        }),
      );

    const lines = installed.map((pkg) => {
      const id = pkg.manifest.id;
      const loaded = loadedById.get(id);
      const settings = (loaded?.settings ?? pkg.manifest.settings ?? []) as IntegrationSettingDef[];
      const settingValues = enrichSettingValues(settings, id);
      const configured =
        loaded?.configured ?? settings.filter((s) => s.required).every((s) => settingValues[s.key]);
      const status: IntegrationStatus = loaded?.status ?? "disconnected";
      const connection = resolveConnection?.(pkg.manifest);
      const own = allDevices.filter((d) => d.integrationId === id);
      const offline = own.filter((d) => d.status === "offline").length;
      const sources = serviceWiring?.sources(id) ?? [];
      // A plugin may live on its default address, never saved: connected, with
      // devices that answer, it proves its service is there.
      const missing =
        status === "connected" && own.some((d) => d.status === "online")
          ? []
          : sources
              .filter((s) => !s.optional && s.instances.length === 0 && s.external === null)
              .map((s) => s.capability);
      const lastSeen = own.reduce<string | null>(
        (last, d) => (d.lastSeen && (!last || d.lastSeen > last) ? d.lastSeen : last),
        null,
      );
      // Connected only tells that the first of the chain answers: Zigbee2MQTT may
      // be stopped behind a broker that works. Not one that is merely starting.
      const serviceIssues = (serviceWiring?.diagnoseAll(id) ?? []).filter(
        (issue) => status !== "connected" || !PASSING_STATES.has(issue.state),
      );

      return {
        id,
        name: loaded?.name ?? pkg.manifest.name,
        description: loaded?.description ?? pkg.manifest.description ?? "",
        icon: loaded?.icon ?? pkg.manifest.icon ?? "Plug",
        status,
        configured,
        settings,
        settingValues,
        ...(loaded?.polling ? { polling: loaded.polling } : {}),
        ...(loaded?.statusDetail ? { statusDetail: loaded.statusDetail } : {}),
        ...(loaded?.serviceIssue ? { serviceIssue: loaded.serviceIssue } : {}),
        ...(serviceIssues.length > 0 ? { serviceIssues } : {}),
        ...(sources.length > 0 ? { sources } : {}),
        ...(missing.length > 0 ? { missing } : {}),
        deviceCount: own.length,
        offlineDeviceCount: offline,
        ...(lastSeen ? { lastSeen } : {}),
        ...(loaded?.supportsOAuth !== undefined ? { supportsOAuth: loaded.supportsOAuth } : {}),
        ...(loaded?.supportsPairing ? { supportsPairing: true } : {}),
        ...(loaded?.supportsRefresh ? { supportsRefresh: true } : {}),
        pluginVersion: pkg.manifest.version,
        ...(pkg.latestVersion ? { latestVersion: pkg.latestVersion } : {}),
        ...(connection ? { connection } : {}),
        enabled: pkg.enabled,
      };
    });

    // Spec 230 — the core integration of the annexes' devices, while an annex
    // is attached. No settings and no actions: the UI opens the Annexes page.
    const solite = loadedById.get(SOLITE_INTEGRATION_ID);
    if (solite && (annexCount?.() ?? 0) > 0 && !lines.some((l) => l.id === solite.id)) {
      const own = allDevices.filter((d) => d.integrationId === solite.id);
      return [
        ...lines,
        {
          id: solite.id,
          name: solite.name,
          description: solite.description,
          icon: solite.icon,
          status: solite.status,
          configured: true,
          settings: [],
          settingValues: {},
          deviceCount: own.length,
          offlineDeviceCount: own.filter((d) => d.status === "offline").length,
          enabled: true,
          core: true,
        },
      ];
    }
    return lines;
  });

  // POST /api/v1/integrations/:id/start — Start an integration
  app.post<{ Params: { id: string } }>("/api/v1/integrations/:id/start", async (request, reply) => {
    if (!request.auth || request.auth.role !== "admin") {
      return reply.code(403).send({ error: "Admin access required" });
    }

    const integration = integrationRegistry.getById(request.params.id);
    if (!integration) {
      return reply.code(404).send({ error: "Integration not found" });
    }

    try {
      // Stop first (stop() is idempotent): starting a running plugin would leak
      // a second client, e.g. a reconnecting MQTT plugin counting energy twice.
      try {
        await integration.stop();
      } catch (err) {
        logger.warn(
          { err, integrationId: integration.id },
          "Stop before start failed, starting anyway",
        );
      }
      await integration.start();
      logger.info({ integrationId: integration.id }, "Integration started via API");
      return { success: true, status: integration.getStatus() };
    } catch (err) {
      logger.error({ err, integrationId: integration.id }, "Failed to start integration");
      return reply.code(500).send({
        error: err instanceof Error ? err.message : "Start failed",
      });
    }
  });

  // POST /api/v1/integrations/:id/refresh — Force a data refresh
  app.post<{ Params: { id: string } }>(
    "/api/v1/integrations/:id/refresh",
    async (request, reply) => {
      if (!request.auth || request.auth.role !== "admin") {
        return reply.code(403).send({ error: "Admin access required" });
      }

      const integration = integrationRegistry.getById(request.params.id);
      if (!integration) {
        return reply.code(404).send({ error: "Integration not found" });
      }

      if (!integration.refresh) {
        return reply.code(400).send({ error: "Integration does not support refresh" });
      }

      if (integration.getStatus() !== "connected") {
        return reply.code(400).send({ error: "Integration not connected" });
      }

      try {
        await integration.refresh();
        logger.info({ integrationId: integration.id }, "Integration refreshed via API");
        return { success: true };
      } catch (err) {
        logger.error({ err, integrationId: integration.id }, "Failed to refresh integration");
        return reply.code(500).send({
          error: err instanceof Error ? err.message : "Refresh failed",
        });
      }
    },
  );

  // GET, POST, DELETE /api/v1/integrations/:id/pairing — is a new device let in,
  // let one in, stop (spec 243)
  const pairing = (
    method: "GET" | "POST" | "DELETE",
    run: (control: PairingControl, body: PairingBody) => Promise<void>,
  ) =>
    app.route<{ Params: { id: string }; Body: PairingBody }>({
      method,
      url: "/api/v1/integrations/:id/pairing",
      ...(method === "POST" ? { schema: { body: PAIRING_BODY } } : {}),
      handler: async (request, reply) => {
        if (!request.auth || request.auth.role !== "admin") {
          return reply.code(403).send({ error: "Admin access required" });
        }
        const integration = integrationRegistry.getById(request.params.id);
        if (!integration) return reply.code(404).send({ error: "Integration not found" });
        const control = integration.pairing;
        if (!control) {
          return reply.code(400).send({
            error: "Integration cannot let a device in from Sowel",
            code: "pairing_unsupported",
          });
        }
        if (method === "POST" && integration.getStatus() !== "connected") {
          return reply
            .code(409)
            .send({ error: "Integration not connected", code: "not_connected" });
        }
        try {
          await run(control, request.body ?? {});
          return pairingStateOf(control);
        } catch (err) {
          logger.error({ err, integrationId: integration.id, method }, "Pairing request failed");
          return reply.code(502).send({
            error: err instanceof Error ? err.message : "Pairing failed",
            code: "pairing_failed",
          });
        }
      },
    });
  pairing("GET", async () => {});
  pairing("POST", async (control, { seconds, network }) => {
    await control.open(seconds ?? PAIRING_MAX_S, network);
    logger.info({ seconds: seconds ?? PAIRING_MAX_S, network }, "Pairing opened via API");
  });
  pairing("DELETE", (control) => control.close());

  // POST /api/v1/integrations/:id/restart — Restart an integration (stop + start)
  app.post<{ Params: { id: string } }>(
    "/api/v1/integrations/:id/restart",
    async (request, reply) => {
      if (!request.auth || request.auth.role !== "admin") {
        return reply.code(403).send({ error: "Admin access required" });
      }

      const integration = integrationRegistry.getById(request.params.id);
      if (!integration) {
        return reply.code(404).send({ error: "Integration not found" });
      }

      try {
        await integration.stop();
        await integration.start();
        logger.info({ integrationId: integration.id }, "Integration restarted via API");
        return { success: true, status: integration.getStatus() };
      } catch (err) {
        logger.error({ err, integrationId: integration.id }, "Failed to restart integration");
        return reply.code(500).send({
          error: err instanceof Error ? err.message : "Restart failed",
        });
      }
    },
  );

  // POST /api/v1/integrations/:id/stop — Stop an integration
  app.post<{ Params: { id: string } }>("/api/v1/integrations/:id/stop", async (request, reply) => {
    if (!request.auth || request.auth.role !== "admin") {
      return reply.code(403).send({ error: "Admin access required" });
    }

    const integration = integrationRegistry.getById(request.params.id);
    if (!integration) {
      return reply.code(404).send({ error: "Integration not found" });
    }

    try {
      await integration.stop();
      logger.info({ integrationId: integration.id }, "Integration stopped via API");
      return { success: true, status: integration.getStatus() };
    } catch (err) {
      logger.error({ err, integrationId: integration.id }, "Failed to stop integration");
      return reply.code(500).send({
        error: err instanceof Error ? err.message : "Stop failed",
      });
    }
  });
}
