import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { trustProxySetting } from "./trusted-proxy.js";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import swagger from "@fastify/swagger";
import type { Logger } from "../core/logger.js";
import type { LogRingBuffer } from "../core/log-buffer.js";
import type { ActivityBuffer } from "../activity/activity-buffer.js";
import type { DeviceManager } from "../devices/device-manager.js";
import type { ZoneManager } from "../zones/zone-manager.js";
import type { ZoneAggregator } from "../zones/zone-aggregator.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import type { EventBus } from "../core/event-bus.js";
import type { IntegrationRegistry } from "../integrations/integration-registry.js";
import type Database from "better-sqlite3";
import type { RecipeManager } from "../recipes/engine/recipe-manager.js";
import type { ModeManager } from "../modes/mode-manager.js";
import type { CalendarManager } from "../modes/calendar-manager.js";
import type { UserManager } from "../auth/user-manager.js";
import type { AuthService } from "../auth/auth-service.js";
import type { MfaService } from "../auth/mfa-service.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { ButtonActionManager } from "../buttons/button-action-manager.js";
import type { HistoryWriter } from "../history/history-writer.js";
import type { InfluxClient } from "../core/influx-client.js";
import type { ChartManager } from "../charts/chart-manager.js";
import type { MqttBrokerManager } from "../mqtt-publishers/mqtt-broker-manager.js";
import type { MqttPublisherManager } from "../mqtt-publishers/mqtt-publisher-manager.js";
import type { MqttPublishService } from "../mqtt-publishers/mqtt-publish-service.js";
import type { NotificationPublisherManager } from "../notifications/notification-publisher-manager.js";
import type { NotificationPublishService } from "../notifications/notification-publish-service.js";
import type { PackageManager } from "../packages/package-manager.js";
import type { PluginLoader } from "../plugins/plugin-loader.js";
import type { BackupManager } from "../backup/backup-manager.js";
import type { SunlightManager } from "../zones/sunlight-manager.js";
import { registerAuthMiddleware } from "../auth/auth-middleware.js";
import { registerDeviceRoutes } from "./routes/devices.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerZoneRoutes } from "./routes/zones.js";
import { registerEquipmentRoutes } from "./routes/equipments.js";
import { IntentService } from "../equipments/intents.js";
import { registerCameraRoutes } from "./routes/camera.js";
import { registerRecipeRoutes } from "./routes/recipes.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerMeRoutes } from "./routes/me.js";
import { registerMfaRoutes } from "./routes/mfa.js";
import { registerUserRoutes } from "./routes/users.js";
import type { PendingRestore } from "../backup/pending-restore.js";
import { registerBackupRoutes } from "./routes/backup.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerModeRoutes } from "./routes/modes.js";
import { registerCalendarRoutes } from "./routes/calendar.js";
import { registerIntegrationRoutes } from "./routes/integrations.js";
import { registerButtonActionRoutes } from "./routes/button-actions.js";
import { registerLogRoutes } from "./routes/logs.js";
import { registerActivityRoutes } from "./routes/activity.js";
import { registerHistoryRoutes } from "./routes/history.js";
import { registerEnergyRoutes } from "./routes/energy.js";
import { registerEvSessionRoutes } from "./routes/ev-sessions.js";
import { registerChartRoutes } from "./routes/charts.js";
import { registerMqttBrokerRoutes } from "./routes/mqtt-brokers.js";
import { registerMqttPublisherRoutes } from "./routes/mqtt-publishers.js";
import { registerNotificationPublisherRoutes } from "./routes/notification-publishers.js";
import { registerPushRoutes } from "./routes/push.js";
import { registerDashboardRoutes } from "./routes/dashboard.js";
import { registerPluginRoutes } from "./routes/plugins.js";
import { registerSystemRoutes } from "./routes/system.js";
import { registerAuditRoutes } from "./routes/audit.js";
import { registerSharedAccessRoutes } from "./routes/shared-access.js";
import { registerAnnexRoutes } from "./routes/annexes.js";
import { registerSetupRoutes } from "./routes/setup.js";
import { registerServiceRoutes } from "./routes/services.js";
import type { AuditLogger } from "../core/audit-logger.js";
import type { PvForecaster } from "../energy/pv/pv-forecaster.js";
import { registerWebSocket } from "./websocket.js";
import { registerServiceUiProxy } from "./routes/service-ui-proxy.js";
import { installValidationErrorHandler, validationAjvOptions } from "./error-handler.js";

interface ServerDeps {
  db: Database.Database;
  deviceManager: DeviceManager;
  /** Spec 143 — not started in shadow mode. */
  batteryMonitor?: import("../devices/battery-monitor.js").BatteryMonitor;
  zoneManager: ZoneManager;
  zoneAggregator: ZoneAggregator;
  equipmentManager: EquipmentManager;
  /** Spec 174 — absent in shadow-mode-only harnesses. */
  timedActionManager?: import("../equipments/timed-action-manager.js").TimedActionManager;
  /** Spec 181 — absent in harnesses that do not exercise shared access. */
  sharedAccessManager?: import("../shared-access/shared-access-manager.js").SharedAccessManager;
  /** Spec 230 — absent in harnesses that do not exercise annexes. */
  annexManager?: import("../annexes/annex-manager.js").AnnexManager;
  annexDiscovery?: import("../annexes/annex-discovery.js").AnnexDiscovery;
  /** Spec 238 — absent in harnesses that do not exercise managed services. */
  serviceManager?: import("../services/service-manager.js").ServiceManager;
  serviceCatalog?: import("../services/service-catalog.js").ServiceCatalog;
  serviceWiring?: import("../services/service-wiring.js").ServiceWiring;
  /** Spec 243 — an integration set up with its services. */
  setupRunner?: import("../services/setup-runner.js").SetupRunner;
  capabilities?: Record<string, import("../shared/types.js").CapabilityInfo>;
  recipeManager: RecipeManager;
  modeManager: ModeManager;
  calendarManager: CalendarManager;
  userManager: UserManager;
  authService: AuthService;
  mfaService: MfaService;
  settingsManager: SettingsManager;
  buttonActionManager: ButtonActionManager;
  historyWriter: HistoryWriter;
  influxClient: InfluxClient;
  chartManager: ChartManager;
  mqttBrokerManager: MqttBrokerManager;
  mqttPublisherManager: MqttPublisherManager;
  mqttPublishService: MqttPublishService;
  notificationPublisherManager: NotificationPublisherManager;
  notificationPublishService: NotificationPublishService;
  pushSubscriptionManager: import("../notifications/push-subscription-manager.js").PushSubscriptionManager;
  vapidKeys: import("../notifications/vapid.js").VapidKeys;
  packageManager: PackageManager;
  pluginLoader: PluginLoader;
  recipeLoader: import("../recipes/recipe-loader.js").RecipeLoader;
  capacityArbiter: import("../energy/capacity-arbiter.js").CapacityArbiter; // spec 140
  batteryControl: import("../energy/battery-control.js").BatteryControl; // spec 273
  // Spec 158 — arbiter daily metrics, read-only surface. Null in tests that
  // do not exercise it.
  arbiterMetricsStore: import("../energy/arbiter-metrics-store.js").ArbiterMetricsStore | null;
  /** Spec 200 — the arbiter gain, read by the Bilan page. Absent in harnesses
   *  that do not exercise it. */
  arbiterGain?: {
    store: import("../energy/arbiter-gain-store.js").ArbiterGainStore;
    meter: import("../energy/arbiter-gain-meter.js").ArbiterGainMeter;
  };
  /** Spec 202 — the dated electricity prices, read by the energy routes. */
  tariffVersions: import("../energy/tariff-version-store.js").TariffVersionStore;
  /** Spec 203 — the daily read of the price file. Absent in harnesses that do not exercise it. */
  priceFileSync?: import("../energy/price-file/price-file-sync.js").PriceFileSync;
  /** Spec 191 — EV charge sessions. Absent in harnesses that do not exercise them. */
  evSessionTracker?: import("../energy/ev-sessions/ev-session-tracker.js").EvSessionTracker;
  pvForecaster: PvForecaster | null;
  backupManager: BackupManager;
  versionChecker: import("../core/version-checker.js").VersionChecker;
  updateManager: import("../core/update-manager.js").UpdateManager;
  tzInfo: {
    tz: string;
    source: "env" | "auto" | "fallback";
    offsetHours: number;
  };
  sunlightManager: SunlightManager;
  eventBus: EventBus;
  activeAlarms?: import("../core/active-alarms.js").ActiveAlarmTracker;
  integrationRegistry: IntegrationRegistry;
  logBuffer: LogRingBuffer;
  activityBuffer: ActivityBuffer;
  auditLogger: AuditLogger;
  logger: Logger;
  corsOrigins: string[];
  /**
   * Socket peers allowed to state the client address through
   * `X-Forwarded-For` (reverse proxy, tunnel connector). Empty = none.
   */
  trustedProxies?: string[];
  /** Spec 124 — exposed by GET /api/v1/system/mode for the UI banner. */
  shadowMode: boolean;
  pendingRestore: PendingRestore;
  /** Issue #401 — restored-data guardrail state + takeover confirm hooks. */
  takeoverPending: boolean;
  confirmTakeover: () => void;
  /** End the process cleanly; Docker's restart policy brings it back. */
  requestRestart: (reason: string) => void;
}

export async function createServer(deps: ServerDeps) {
  const {
    db,
    deviceManager,
    batteryMonitor,
    zoneManager,
    zoneAggregator,
    equipmentManager,
    timedActionManager,
    sharedAccessManager,
    annexManager,
    annexDiscovery,
    serviceManager,
    serviceCatalog,
    serviceWiring,
    setupRunner,
    capabilities,
    recipeManager,
    modeManager,
    calendarManager,
    userManager,
    authService,
    mfaService,
    settingsManager,
    buttonActionManager,
    historyWriter,
    influxClient,
    chartManager,
    mqttBrokerManager,
    mqttPublisherManager,
    mqttPublishService,
    notificationPublisherManager,
    notificationPublishService,
    pushSubscriptionManager,
    vapidKeys,
    packageManager,
    pluginLoader,
    recipeLoader,
    capacityArbiter,
    batteryControl,
    arbiterMetricsStore,
    arbiterGain,
    tariffVersions,
    priceFileSync,
    pvForecaster,
    backupManager,
    versionChecker,
    updateManager,
    tzInfo,
    sunlightManager,
    eventBus,
    activeAlarms,
    integrationRegistry,
    logBuffer,
    activityBuffer,
    auditLogger,
    logger,
    corsOrigins,
    trustedProxies = [],
    shadowMode,
    takeoverPending,
    confirmTakeover,
    requestRestart,
    pendingRestore,
  } = deps;

  const app = Fastify({
    logger: false,
    ajv: validationAjvOptions,
    trustProxy: trustProxySetting(trustedProxies),
  });
  if (trustedProxies.length > 0) {
    logger.info(
      { trustedProxies },
      "Client address taken from X-Forwarded-For for trusted proxies",
    );
  }

  // Schema-validation failures answer as { error } / 400 (issue #452).
  installValidationErrorHandler(app);

  // OpenAPI spec generation (issue #452 follow-up). @fastify/swagger reads the
  // JSON schemas declared on routes (added by the #452 rollout) and builds an
  // OpenAPI 3 document, served as JSON at GET /api/v1/openapi.json below. Must be
  // registered before the routes so it captures their schemas. No Swagger UI is
  // mounted — this exposes the machine-readable spec only.
  const pkgVersion = (
    JSON.parse(
      readFileSync(resolve(import.meta.dirname ?? ".", "../../package.json"), "utf-8"),
    ) as { version: string }
  ).version;
  await app.register(swagger, {
    openapi: {
      info: { title: "Sowel API", version: pkgVersion },
      servers: [{ url: "/" }],
    },
  });

  // CORS
  await app.register(cors, {
    origin: corsOrigins,
    methods: ["GET", "PUT", "POST", "DELETE", "OPTIONS"],
  });

  // Security headers (CSP, X-Frame-Options, Referrer-Policy, X-Content-Type-Options).
  // HSTS is set conditionally below (HTTPS only) to avoid breaking local HTTP setups.
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // Google Fonts CSS (`fonts.googleapis.com`) is loaded as a stylesheet
        // from ui/index.html for the Nunito heading font.
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        // blob: added for spec 133 camera snapshots — the media-proxy
        // route requires the Authorization header, so a plain <img
        // src="/api/..."> can't be used; the UI fetches the JPEG as a
        // Blob and renders it via URL.createObjectURL(blob) instead
        // (useCameraSnapshot.ts). Without blob: here, that <img> is
        // silently blocked by CSP — no console error surfaced on the
        // element itself, it just never paints. Confirmed live
        // (2026-08-04): opening the same blob: URL via "open image in
        // new tab" bypassed the page's CSP entirely and rendered fine,
        // which is what pointed at CSP rather than a fetch/data bug.
        imgSrc: ["'self'", "data:", "blob:"],
        // Same underlying issue as imgSrc's blob: above, one layer up the
        // stack: hls.js/MediaSource assigns a blob: URL to the <video>
        // element itself (not just the segments it fetches over
        // connect-src). Without an explicit media-src, this fell back to
        // default-src, which lacks blob: — and CSP enforcement here is
        // stricter in Chrome than Firefox, so live view failed silently
        // and *only* in Chrome (desktop and Android alike), never
        // Firefox, with zero network requests — confirmed live
        // (2026-08-04): Firefox played the stream fine, Chrome failed
        // instantly on both platforms, which is what pointed here rather
        // than at anything platform-specific.
        mediaSrc: ["'self'", "blob:"],
        connectSrc: ["'self'", "ws:", "wss:"],
        // Font files: own bundle (Inter is inlined as `data:` URIs by Vite)
        // plus `fonts.gstatic.com` for the Nunito heading font loaded by index.html.
        fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        // Helmet sets this by default. We disable it because most Sowel
        // deployments are LAN-only on plain HTTP — forcing HTTPS would
        // break asset loading. Reverse proxies that terminate TLS still
        // benefit from the conditional HSTS header below.
        "upgrade-insecure-requests": null,
      },
    },
    strictTransportSecurity: false,
    frameguard: { action: "deny" },
    referrerPolicy: { policy: "no-referrer" },
    noSniff: true,
  });

  // HSTS only when the request arrived over HTTPS (via reverse proxy or direct TLS).
  app.addHook("onSend", (req, reply, payload, done) => {
    const xfProto = req.headers["x-forwarded-proto"];
    const proto =
      (Array.isArray(xfProto) ? xfProto[0] : xfProto) ??
      ((req.socket as { encrypted?: boolean }).encrypted ? "https" : "http");
    if (proto === "https") {
      reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    done(null, payload);
  });

  // Rate limiting (global: 300 req/min per IP — SPA makes many parallel calls)
  await app.register(rateLimit, {
    max: 300,
    timeWindow: "1 minute",
  });

  // Multipart file uploads (for backup restore)
  await app.register(multipart, { limits: { fileSize: 500 * 1024 * 1024 } }); // 500 MB

  // WebSocket — confirm the `bearer.<token>` subprotocol on handshake so that
  // browsers don't drop the connection. Other subprotocols are refused.
  await app.register(websocket, {
    options: {
      handleProtocols: (protocols: Set<string> | string[]) => {
        const list = protocols instanceof Set ? Array.from(protocols) : protocols;
        const bearer = list.find((p) => p.startsWith("bearer."));
        return bearer ?? false;
      },
    },
  });

  // Prevent browser caching on time-sensitive API routes
  const noCacheRoutes = ["/api/v1/energy/", "/api/v1/charts/", "/api/v1/logs"];
  app.addHook("onSend", (_req, reply, payload, done) => {
    if (noCacheRoutes.some((r) => _req.url.startsWith(r))) {
      reply.header("Cache-Control", "no-store");
    }
    done(null, payload);
  });

  // Auth middleware (must be registered before routes)
  registerAuthMiddleware(app, { authService, userManager, logger });

  // OpenAPI spec (issue #452 follow-up). Machine-readable document built by
  // @fastify/swagger from the route schemas. Not in PUBLIC_ROUTES, so it sits
  // behind the auth middleware like any other /api route — authenticated users
  // can fetch it; add it to PUBLIC_ROUTES to expose it anonymously.
  app.get("/api/v1/openapi.json", async () => app.swagger());

  // Register routes
  registerHealthRoutes(app, {
    deviceManager,
    integrationRegistry,
    authService,
    activeAlarms,
    logger,
  });
  // Set further down, with the services: a logout also ends their interfaces.
  let endServiceUis: (userId: string) => void = () => {};
  registerAuthRoutes(app, {
    authService,
    userManager,
    auditLogger,
    onLogout: (userId) => endServiceUis(userId),
    logger,
  });
  registerMeRoutes(app, { authService, mfaService, userManager, auditLogger, logger });
  registerMfaRoutes(app, { authService, mfaService, userManager, auditLogger, logger });
  registerUserRoutes(app, { userManager, authService, mfaService, auditLogger, logger });
  registerDeviceRoutes(app, { deviceManager, equipmentManager, batteryMonitor, logger });
  registerZoneRoutes(app, { zoneManager, zoneAggregator, equipmentManager, logger });
  registerEquipmentRoutes(app, {
    equipmentManager,
    timedActionManager,
    intentService: new IntentService({
      equipmentManager,
      eventBus,
      settings: settingsManager,
      logger,
    }),
    logger,
  });
  registerCameraRoutes(app, { equipmentManager, eventBus, logger });
  registerRecipeRoutes(app, { recipeManager, logger });
  registerModeRoutes(app, { modeManager, buttonActionManager, auditLogger, userManager, logger });
  registerCalendarRoutes(app, { calendarManager, logger });
  registerBackupRoutes(app, {
    backupManager,
    pendingRestore,
    updateManager,
    requestRestart,
    auditLogger,
    userManager,
    logger,
  });
  registerSettingsRoutes(app, {
    settingsManager,
    eventBus,
    auditLogger,
    userManager,
    settingInfo: (id, key) => packageManager.settingInfo(id, key),
    coreSettingInfo: (key) => batteryControl.settingInfo(key),
    logger,
  });
  registerIntegrationRoutes(app, {
    integrationRegistry,
    settingsManager,
    deviceManager,
    pluginLoader,
    annexCount: annexManager ? () => annexManager.getAll().length : undefined,
    resolveConnection: (manifest) => packageManager.resolveConnection(manifest),
    serviceWiring,
    logger,
  });
  registerButtonActionRoutes(app, { buttonActionManager, logger });
  registerHistoryRoutes(app, {
    historyWriter,
    influxClient,
    equipmentManager,
    eventBus,
    zoneManager,
    sunlightManager,
    logger,
  });
  registerChartRoutes(app, { chartManager });
  registerMqttBrokerRoutes(app, { mqttBrokerManager });
  if (annexManager)
    registerAnnexRoutes(app, { annexManager, userManager, discovery: annexDiscovery });
  if (serviceManager && serviceCatalog && serviceWiring)
    registerServiceRoutes(app, {
      serviceManager,
      serviceCatalog,
      serviceWiring,
      auditLogger,
      userManager,
    });
  if (serviceWiring && setupRunner)
    registerSetupRoutes(app, {
      setupRunner,
      serviceWiring,
      capabilities: capabilities ?? {},
      auditLogger,
      userManager,
    });
  if (serviceManager)
    endServiceUis = registerServiceUiProxy(app, {
      serviceManager,
      authService,
      userManager,
      auditLogger,
      corsOrigins,
      logger,
    });
  registerMqttPublisherRoutes(app, { mqttPublisherManager, mqttPublishService });
  registerNotificationPublisherRoutes(app, {
    notificationPublisherManager,
    notificationPublishService,
  });
  registerPushRoutes(app, { pushSubscriptionManager, vapidKeys });
  registerEnergyRoutes(app, {
    pvForecaster,
    equipmentManager,
    influxClient,
    settingsManager,
    tariffClassifier: historyWriter.getTariffClassifier(),
    tariffVersions,
    priceFileSync: priceFileSync ?? null,
    capacityArbiter,
    batteryControl,
    arbiterMetricsStore,
    arbiterGain: arbiterGain ?? null,
    logger,
  });
  if (deps.evSessionTracker) {
    registerEvSessionRoutes(app, { evSessionTracker: deps.evSessionTracker, logger });
  }
  registerDashboardRoutes(app, { db, recipeManager });
  registerPluginRoutes(app, {
    packageManager,
    pluginLoader,
    recipeLoader,
    integrationRegistry,
    onUninstalled: (pluginId) => {
      serviceWiring?.forgetPlugin(pluginId);
      equipmentManager.forgetIntegration(pluginId);
    },
    auditLogger,
    userManager,
    logger,
  });
  registerAuditRoutes(app, { auditLogger, logger });
  if (sharedAccessManager)
    registerSharedAccessRoutes(app, {
      sharedAccessManager,
      userManager,
      authService,
      logger,
    });
  registerSystemRoutes(app, {
    versionChecker,
    updateManager,
    tzInfo,
    sunlightManager,
    shadowMode,
    takeoverPending,
    confirmTakeover,
    requestRestart,
    logger,
  });
  registerLogRoutes(app, { logBuffer, logger });
  registerActivityRoutes(app, { activityBuffer, logger });
  registerWebSocket(app, { eventBus, authService, logBuffer, logger, corsOrigins });

  // Serve UI static files from project root ui-dist/
  const currentDir = import.meta.dirname ?? dirname(fileURLToPath(import.meta.url));
  const uiDir = resolve(currentDir, "../../ui-dist");
  if (existsSync(uiDir)) {
    await app.register(fastifyStatic, {
      root: uiDir,
      prefix: "/",
      wildcard: false,
    });

    // Prevent iOS from aggressively caching PWA manifest and icons
    app.addHook("onSend", (_req, reply, payload, done) => {
      const url = _req.url;
      if (
        url.endsWith(".webmanifest") ||
        url.endsWith("manifest.json") ||
        url.includes("apple-touch-icon") ||
        url.match(/pwa-.*\.png$/)
      ) {
        reply.header("Cache-Control", "no-cache, no-store, must-revalidate");
      }
      done(null, payload);
    });

    // Serve static files (assets, service workers, fonts) and SPA fallback
    app.setNotFoundHandler((_req, reply) => {
      const pathname = _req.url.split("?")[0];
      if (/\.\w+$/.test(pathname)) {
        // Try serving as a static file from ui-dist
        void reply.sendFile(pathname.slice(1));
        return;
      }
      // SPA fallback for navigation routes (no file extension)
      void reply.sendFile("index.html");
    });

    logger.info(`Serving UI from ${uiDir}`);
  }

  return app;
}
