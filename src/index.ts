import { resolve, dirname } from "node:path";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { hostname } from "node:os";
import { loadConfig } from "./config.js";
import { createLogger, purgeLegacyLogFiles } from "./core/logger.js";
import { LogRingBuffer } from "./core/log-buffer.js";
import { installProcessCrashHandlers } from "./core/process-crash-handlers.js";
import { AuditLogger } from "./core/audit-logger.js";
import { openDatabase, runMigrations } from "./core/database.js";
import {
  detectTimezone,
  houseTimezone,
  probeTimezone,
  readHomeCoordinatesRaw,
} from "./core/timezone.js";
import { ActiveAlarmTracker } from "./core/active-alarms.js";
import { EventBus } from "./core/event-bus.js";
import { DeviceManager } from "./devices/device-manager.js";
import { ZoneManager } from "./zones/zone-manager.js";
import { EquipmentManager } from "./equipments/equipment-manager.js";
import { EquipmentStatusTracker } from "./equipments/equipment-status-tracker.js";
import { OrderConfirmationTracker } from "./equipments/order-confirmation-tracker.js";
import { BatteryMonitor } from "./devices/battery-monitor.js";
import { PoolRuntimeTracker } from "./equipments/pool-runtime-tracker.js";
import { TimedActionManager } from "./equipments/timed-action-manager.js";
import { SharedAccessManager } from "./shared-access/shared-access-manager.js";
import { createSharedAccessApi } from "./shared-access/plugin-api.js";
import { PoolWaterTempTracker } from "./equipments/pool-water-temp-tracker.js";
import { VmcSpeedTracker } from "./equipments/vmc-controller.js";
import { WeatherTempExtremesTracker } from "./equipments/weather-temp-extremes-tracker.js";
import { ZoneAggregator } from "./zones/zone-aggregator.js";
import { SunlightManager } from "./zones/sunlight-manager.js";
import { RecipeManager } from "./recipes/engine/recipe-manager.js";
import { createShutdownController } from "./core/shutdown-controller.js";

/** Half the shutdown budget, so the steps after stopAll() always get a share. */
const INTEGRATION_STOP_TIMEOUT_MS = 4000;
/**
 * How long after the signal a running service operation may still end (#1652).
 * Counted from the start of the shutdown, not from the wait: with the limit
 * above it leaves 1 s of the controller's 8 s, themselves inside Docker's 10 s,
 * to the steps that come after it.
 */
const SERVICE_OPERATION_DEADLINE_MS = 3000;
/**
 * Issue #702 — how long recipe instances wait for the integrations they drive
 * to report "connected" before starting anyway. Recipes used to go live while
 * `startAll()` was still connecting, so their first orders were dispatched at
 * integrations that could not carry them and were dropped. The wait is bounded
 * so one unreachable cloud integration cannot hold every automation: whatever
 * still slips through is caught by the order confirmation tracker, which
 * replays it when the integration connects.
 */
const RECIPE_START_READINESS_TIMEOUT_MS = 30_000;
import { BatteryControl } from "./energy/battery-control.js";
import { BatteryRecorder } from "./energy/battery-recorder.js";
import { keepDailyEnergyOnLocalDays } from "./energy/energy-daily-rebuild.js";
import { CapacityArbiter } from "./energy/capacity-arbiter.js";
import { ArbiterJournalStore } from "./energy/arbiter-journal-store.js";
import { ArbiterSurplusStore } from "./energy/arbiter-surplus-store.js";
import { ArbiterMetricsStore } from "./energy/arbiter-metrics-store.js";
import { ArbiterMetricsRollup } from "./energy/arbiter-metrics-rollup.js";
import { ArbiterGainStore } from "./energy/arbiter-gain-store.js";
import { ArbiterGainMeter } from "./energy/arbiter-gain-meter.js";
import { TariffVersionStore } from "./energy/tariff-version-store.js";
import { CONTRACT_SETTING_KEY, pricesOnOrNull, resolveContract } from "./energy/pricing.js";
import { PriceFileSync } from "./energy/price-file/price-file-sync.js";
import { ActivityBuffer } from "./activity/activity-buffer.js";
import { ActivityStore } from "./activity/activity-store.js";
import { RecipeLoader } from "./recipes/recipe-loader.js";
import { VersionChecker } from "./core/version-checker.js";
import { UpdateManager } from "./core/update-manager.js";
import { DockerHost } from "./services/docker-host.js";
import { ServiceCatalog } from "./services/service-catalog.js";
import { ServiceManager } from "./services/service-manager.js";
import { ServiceWiring } from "./services/service-wiring.js";
import { SetupRunner } from "./services/setup-runner.js";
import { loadCapabilities } from "./services/capabilities.js";
import { BackupManager, SERVICE_RESTORE_SUBDIR } from "./backup/backup-manager.js";
import { PendingRestore, raiseRestoreAlarm, runPendingRestore } from "./backup/pending-restore.js";
import { UserManager } from "./auth/user-manager.js";
import { AuthService } from "./auth/auth-service.js";
import { MfaService } from "./auth/mfa-service.js";
import { SettingsManager } from "./core/settings-manager.js";
import {
  resolveInstanceIdentity,
  confirmTakeover,
  shouldPromptTakeover,
} from "./core/instance-identity.js";
import { ModeManager } from "./modes/mode-manager.js";
import { CalendarManager } from "./modes/calendar-manager.js";
import { ButtonActionManager } from "./buttons/button-action-manager.js";
import { IntegrationRegistry } from "./integrations/integration-registry.js";
import { EnergyAggregator } from "./energy/energy-aggregator.js";
import { HomeBatteryWatch } from "./energy/home-battery-watch.js";
import { HomeBatteryIntegrator } from "./energy/home-battery-integrator.js";
import { SelfConsumptionWriter } from "./energy/self-consumption-writer.js";
import { HistoryWriter } from "./history/history-writer.js";
import { PowerSubmeterIntegrator } from "./energy/power-submeter-integrator.js";
import { EvSessionStore } from "./energy/ev-sessions/ev-session-store.js";
import { EvSessionTracker } from "./energy/ev-sessions/ev-session-tracker.js";
import { InfluxClient } from "./core/influx-client.js";
import { ChartManager } from "./charts/chart-manager.js";
import { MqttBrokerManager } from "./mqtt-publishers/mqtt-broker-manager.js";
import { MqttPublisherManager } from "./mqtt-publishers/mqtt-publisher-manager.js";
import { MqttPublishService } from "./mqtt-publishers/mqtt-publish-service.js";
import { NotificationPublisherManager } from "./notifications/notification-publisher-manager.js";
import { PushSubscriptionManager } from "./notifications/push-subscription-manager.js";
import { ensureVapidKeys } from "./notifications/vapid.js";
import { CameraNotifier } from "./notifications/camera-notifier.js";
import { WebPushChannel } from "./notifications/channels/web-push.js";
import { NotificationPublishService } from "./notifications/notification-publish-service.js";
import { PackageManager } from "./packages/package-manager.js";
import { PluginLoader } from "./plugins/plugin-loader.js";
import { createServer } from "./api/server.js";
import { AnnexManager } from "./annexes/annex-manager.js";
import { AnnexMirror } from "./annexes/annex-mirror.js";
import { AnnexAutomationsReader } from "./annexes/annex-automations.js";
import { AnnexDiscovery } from "./annexes/annex-discovery.js";
import { createSoliteIntegration } from "./annexes/solite-integration.js";

/**
 * Clean up any stale PID file from a previous run.
 * In Docker, PID is always 1 so the old lock check was unreliable
 * (it detected itself as "another instance"). Docker's container_name
 * already ensures single-instance; we just clean up the file.
 */
function cleanStalePidFile(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true });
  const pidFile = resolve(dataDir, "sowel.pid");
  if (existsSync(pidFile)) {
    try {
      unlinkSync(pidFile);
    } catch {
      // Ignore — file may not exist
    }
  }
}

async function main() {
  // 0. Clean up any stale PID file from a previous run
  cleanStalePidFile("./data");

  // Issue #696 — ONE signal listener for the whole process lifetime.
  //
  // This used to be an immediate `process.exit(0)` here plus the graceful
  // `shutdown` registered at the end of boot. Node runs signal listeners in
  // registration order, so this one always won and the graceful sequence never
  // ran: integrations were never stopped, `db.close()` never called, and the
  // InfluxDB write buffer was dropped on every container restart.
  //
  // The controller keeps both behaviours without the ordering trap. Until
  // `setGraceful` is called it exits immediately, so a hang during boot stays
  // killable; afterwards the same listener runs the real sequence.
  const shutdownController = createShutdownController();
  shutdownController.install();

  // 1. Load configuration
  let config = loadConfig();

  // 1b. A restore waits for this start (#1703). It is done before anything
  // else exists: nothing acts on the house, and nothing holds the data it
  // replaces. The archive may carry other secrets, so they are read again.
  const migrationsDir = resolve(
    import.meta.dirname ?? new URL(".", import.meta.url).pathname,
    "../migrations",
  );
  const restoreOutcome = await runPendingRestore(config, migrationsDir);
  if (restoreOutcome) config = loadConfig();

  // 2. Open SQLite database (BEFORE logger — needed for timezone detection)
  //    The database opens without a logger at this stage; log messages about
  //    db creation will be emitted later once the logger is ready.
  const db = openDatabase(config.sqlite.path);

  // 3. Detect timezone from home settings BEFORE creating the logger.
  //    ⚠️ CRITICAL: pino uses `new Date()` on first log, which caches the TZ
  //    in V8. We must set `process.env.TZ` before that first Date call.
  const { latitude, longitude } = readHomeCoordinatesRaw(db);
  const tzResult = detectTimezone({
    latitude,
    longitude,
    tzEnv: process.env["TZ"],
  });
  process.env["TZ"] = tzResult.tz;
  const tzProbe = probeTimezone();

  // 4. Initialize logger with ring buffer for UI log viewer
  //    (Date is now using the correct TZ.)
  const logBuffer = new LogRingBuffer();
  const logHandle = createLogger(config.log.level, logBuffer);
  const logger = logHandle.logger;
  // From here on a signal during boot says so instead of exiting silently,
  // which would read as a crash in the logs (#696).
  shutdownController.setLogger(logger);

  // Spec 124 — run a boot step only outside shadow mode; in shadow mode emit a
  // single consistent "Skipping <label>" line. `config.shadowMode` is read live
  // so a takeover flip (below) is honoured. Supports sync and async steps.
  const runUnlessShadow = async (label: string, fn: () => void | Promise<void>): Promise<void> => {
    if (config.shadowMode) {
      logger.warn({ module: "shadow-mode" }, `Skipping ${label}`);
      return;
    }
    await fn();
  };

  // Spec 112: install crash handlers as soon as the logger is ready.
  // Throws before this point are caught by the `main().catch()` block
  // at the bottom of this file (stderr JSON fallback).
  installProcessCrashHandlers(logger);

  // #400 follow-up — pre-date-format log files are invisible to pino-roll's
  // retention; drop the ones past the normal 14-day window.
  purgeLegacyLogFiles(logger);

  // Flush deferred timezone diagnostics
  const tzLogger = logger.child({ module: "timezone" });
  for (const msg of tzResult.diag) {
    tzLogger.info(msg);
  }
  tzLogger.info(
    {
      tz: tzResult.tz,
      source: tzResult.source,
      probe: tzProbe.probe,
      offsetHours: tzProbe.offsetHours,
    },
    "Timezone applied",
  );

  logger.info("Sowel — Founded by Marc Chachereau — AGPL-3.0");

  // Spec 124 — Shadow mode banner. Emit BEFORE any subsystem boots so
  // the warning is the first non-tz line in the log. The hostname is
  // included so the operator can verify they did not flip the env var
  // on production by mistake (`os.hostname()` returns the container's
  // hostname under Docker, but for shadow runs that is meaningful
  // enough).
  if (config.shadowMode) {
    logger.warn(
      {
        module: "shadow-mode",
        hostname: hostname(),
      },
      "SHADOW MODE ACTIVE — outbound integrations, recipes, publishers, and version checks are disabled. This instance is safe to run against a copy of production data.",
    );
  }

  // WAN exposure warnings (spec 105)
  const corsRaw = process.env["CORS_ORIGINS"];
  if (corsRaw === "*") {
    logger.warn(
      "CORS is set to wildcard '*'. This is dangerous if Sowel is exposed to the Internet. Restrict CORS_ORIGINS to known origins.",
    );
    const apiHost = process.env["API_HOST"];
    if (apiHost !== "127.0.0.1" && apiHost !== "localhost") {
      logger.warn(
        { apiHost: apiHost ?? "0.0.0.0" },
        "CORS=* combined with a non-loopback API_HOST is the highest-risk configuration. Restrict at least one before exposing this instance to the public Internet.",
      );
    }
  }

  // Snapshot for /api/v1/system/timezone endpoint
  const tzInfo = {
    tz: tzResult.tz,
    source: tzResult.source,
    offsetHours: tzProbe.offsetHours,
  };

  // 5. Run migrations
  runMigrations(db, migrationsDir, logger);

  // 4. Create Settings Manager
  const settingsManager = new SettingsManager(db);

  // 4b. Issue #401 — restored-data guardrail. A database restored from
  // another deployment (prod backup on a dev machine, hardware migration)
  // must not dial out with the origin's brokers and OAuth grants. When the
  // stored instance id disagrees with the local marker, force the spec 124
  // shadow gates for this boot; the admin confirms the takeover in the UI
  // (or via SOWEL_TAKEOVER=1) and restarts to arm the instance.
  // Read before the block below mutates it: a pending takeover forces shadow
  // mode on, so `config.shadowMode` no longer tells us whether the operator
  // asked for a shadow run. `shouldPromptTakeover` needs the operator's intent.
  const shadowModeFromEnv = config.shadowMode;
  const identity = resolveInstanceIdentity({
    settingsManager,
    dataDir: config.dataDir,
    takeoverConfirmed: config.takeoverConfirmed,
    logger,
  });
  if (identity.takeoverPending && !config.shadowMode) {
    config.shadowMode = true;
    logger.warn(
      { module: "instance-identity", hostname: hostname() },
      "TAKEOVER PENDING — starting with shadow gates active: outbound integrations, recipes, publishers, notifications, and version checks are disabled until the takeover is confirmed.",
    );
  }

  // 5. Create Event Bus
  const eventBus = new EventBus(logger);
  const activeAlarms = new ActiveAlarmTracker(eventBus);

  // 6. Create Device Manager
  const deviceManager = new DeviceManager(db, eventBus, logger);

  // 7. Create Integration Registry and register plugins
  const integrationRegistry = new IntegrationRegistry(logger);

  // 8. Create Zone Manager & ensure root zone exists
  const zoneManager = new ZoneManager(db, eventBus, logger);
  zoneManager.ensureRootZone();

  // 9. Create Equipment Manager (uses IntegrationRegistry for order dispatch)
  const equipmentManager = new EquipmentManager(
    db,
    eventBus,
    integrationRegistry,
    deviceManager,
    logger,
  );
  // Spec 273 — taken before any recipe or plugin runs, so that none of them can.
  const sendBatterySetpoint = equipmentManager.takeBatterySetpointSender();
  equipmentManager.repairFormerNames();
  equipmentManager.repairMeasureCategories();

  // 9b. Create Pool Runtime Tracker (accumulates daily ON-time per pool_pump)
  const poolRuntimeTracker = new PoolRuntimeTracker(db, eventBus, equipmentManager, logger);
  equipmentManager.registerComputedDataProvider((eqId) =>
    poolRuntimeTracker.getComputedDataForEquipment(eqId),
  );

  // 9c. Create Pool Water Temp Tracker (gates water temp by filtration/mode for pool_heat_pump)
  const poolWaterTempTracker = new PoolWaterTempTracker(db, eventBus, equipmentManager, logger);
  equipmentManager.registerComputedDataProvider((eqId) =>
    poolWaterTempTracker.getComputedDataForEquipment(eqId),
  );

  // 9d. Temp extremes tracker (spec 134, widened by spec 211) — daily min/max
  // per thermometer binding (weather stations and any room/outdoor reading),
  // exposed as computed data.
  const weatherTempExtremesTracker = new WeatherTempExtremesTracker(
    db,
    eventBus,
    equipmentManager,
    logger,
  );
  equipmentManager.registerComputedDataProvider((eqId) =>
    weatherTempExtremesTracker.getComputedDataForEquipment(eqId),
  );

  // 9e. VMC speed tracker (spec 153) — exposes computed `speed` (off/v1/v2) on
  // vmc equipments, derived from the observed low/high relay state bindings.
  const vmcSpeedTracker = new VmcSpeedTracker({
    getById: (eqId) => equipmentManager.getById(eqId),
    getDataBindingsWithValues: (eqId) => equipmentManager.getDataBindingsWithValues(eqId),
    logger,
  });
  equipmentManager.registerComputedDataProvider((eqId) =>
    vmcSpeedTracker.getComputedDataForEquipment(eqId),
  );

  // 10. Create Zone Aggregator + Sunlight Manager
  const zoneAggregator = new ZoneAggregator(zoneManager, equipmentManager, eventBus, logger);
  const sunlightManager = new SunlightManager(settingsManager, eventBus, logger);
  zoneAggregator.setSunlightManager(sunlightManager);

  // 10b. Equipment availability tracker (spec 116) — emits equipment.status.changed
  // on transitions between online/degraded/offline so the WebSocket layer can push
  // the new state to UI clients without polling.
  const equipmentStatusTracker = new EquipmentStatusTracker(equipmentManager, eventBus, logger);
  equipmentStatusTracker.start();

  // 10c. Order delivery confirmation (spec 141) — watches dispatched orders,
  // raises an alarm when the mirror binding never reports the ordered value,
  // and re-dispatches once when the target device comes back online. Inert in
  // shadow mode along with everything else that dispatches orders.
  const orderConfirmationTracker = new OrderConfirmationTracker(
    eventBus,
    equipmentManager,
    deviceManager,
    integrationRegistry,
    logger,
  );
  await runUnlessShadow("orderConfirmationTracker.init()", () => orderConfirmationTracker.init());

  // 10c-bis. Timed actions (spec 174) — the engine's own "act now, revert after
  // N minutes". Created here so every equipment query carries the deadline that
  // stands on it; STARTED in section 18d, because starting it rehydrates the
  // deadlines the previous run left behind and can dispatch a revert on the
  // spot, which a shadow instance must never do.
  const timedActionManager = new TimedActionManager(
    db,
    eventBus,
    equipmentManager,
    deviceManager,
    integrationRegistry,
    logger,
  );
  equipmentManager.registerTimedActionProvider((eqId) => timedActionManager.getFor(eqId));

  // 10c-ter. Shared access (spec 181) — off by default. Created here so plugins
  // get their scoped API at load time; STARTED in section 17 like the timed
  // actions, since starting it writes (the default profile, the housekeeping).
  const sharedAccessManager = new SharedAccessManager({
    db,
    eventBus,
    equipmentManager,
    settingsManager,
    logger,
  });
  sharedAccessManager.setPluginDirectory(() =>
    integrationRegistry.getAll().map((p) => ({ id: p.id, name: p.name })),
  );

  // 10d. Low battery monitor (spec 143) — raises a system alarm when a
  // battery-powered device drops under the threshold, reminding weekly until
  // the cell is replaced. Not started in shadow mode: a shadow instance must
  // not push notifications to the user's phone.
  const batteryMonitor = new BatteryMonitor(db, eventBus, deviceManager, equipmentManager, logger);
  await runUnlessShadow("batteryMonitor.init()", () => batteryMonitor.init());

  // 11. Create InfluxDB client and connect
  const influxClient = new InfluxClient(logger, eventBus);
  influxClient.connect(config.influx);

  // Setup downsampling buckets and tasks (fire-and-forget). On a fresh install
  // InfluxDB is often not answering yet, so wait for it first (#1284).
  influxClient
    .waitUntilReady()
    .then((ready) => {
      if (!ready) {
        logger.warn(
          "InfluxDB did not answer, or its org did not resolve, within 120 s — bucket/task setup skipped until next restart",
        );
        return;
      }
      return Promise.all([
        // Rain copies from the hourly bucket, so it waits for that bucket to exist.
        influxClient.ensureBuckets().then(() => influxClient.ensureRainBuckets()),
        influxClient.ensureDownsamplingTasks(),
        // Once the task cuts local days: the past days it cut in UTC (#1750).
        influxClient.ensureEnergyBuckets().then((ready) => {
          const influx = influxClient.getConfig();
          if (!ready || !influx) return;
          keepDailyEnergyOnLocalDays({
            store: influxClient,
            bucket: influx.bucket,
            org: influx.org,
            tz: houseTimezone(),
            logger: logger.child({ module: "energy-daily-rebuild" }),
          });
        }),
      ]);
    })
    .catch((err) => {
      logger.warn({ err }, "InfluxDB bucket/task setup failed — will retry on next restart");
    });

  // 11a. Create History Writer (passive observer — subscribes to events, writes to InfluxDB)
  const historyWriter = new HistoryWriter(
    eventBus,
    settingsManager,
    equipmentManager,
    influxClient,
    logger,
  );

  // 11b. Create Chart Manager
  const chartManager = new ChartManager(db, logger);

  // 11c. Create MQTT Broker Manager & Publisher Manager (service created after RecipeManager)
  const mqttBrokerManager = new MqttBrokerManager(db, eventBus, logger);
  const mqttPublisherManager = new MqttPublisherManager(db, eventBus, logger);

  // 11c-bis. Spec 230 — annexes: one client per attached Solite box, started
  // after the server listens (step 17a-ter), stopped at shutdown. The mirror
  // keeps the boxes' rooms, equipments and devices as Sowel rows (slice B);
  // their devices belong to the core integration `solite`. What runs on the
  // boxes (their recipe instances and modes) is read after each reconcile and
  // kept in memory (slice D).
  // eslint-disable-next-line prefer-const -- the mirror reads the manager built just below
  let annexManager: AnnexManager;
  const annexAutomations = new AnnexAutomationsReader({
    db,
    eventBus,
    logger,
    getClient: (id) => annexManager.getClient(id),
  });
  const annexMirror = new AnnexMirror({
    db,
    eventBus,
    deviceManager,
    deviceWriter: deviceManager.takeMirrorWriter(),
    zoneWriter: zoneManager.takeMirrorWriter(),
    equipmentWriter: equipmentManager.takeMirrorWriter(),
    logger,
    getClient: (id) => annexManager.getClient(id),
    getAnnex: (id) => annexManager.getById(id),
    onReconciled: (id) => annexAutomations.onReconciled(id),
  });
  annexManager = new AnnexManager(db, eventBus, settingsManager, zoneManager, logger, {
    isShadow: () => config.shadowMode,
    mirror: annexMirror,
    automations: annexAutomations,
  });
  integrationRegistry.register(createSoliteIntegration(annexManager));
  // Spec 230 (FR11) — orders on an annex's equipments go to its box.
  equipmentManager.setAnnexOrderDispatcher(annexManager);
  // Spec 230 (FR13, slice E) — the Solite boxes heard on the network (mDNS),
  // listed in the attach form. Started with the annexes' links (17a-ter).
  const annexDiscovery = new AnnexDiscovery({
    logger,
    attachedBoxNames: () => annexManager.getAll().map((a) => a.boxName),
  });

  // 11c-bis. Whether the home battery's power can be true (spec 258). Before its
  // readers, the arbiter first: they then read the verdict of the same report.
  const homeBatteryWatch = new HomeBatteryWatch(
    eventBus,
    settingsManager,
    equipmentManager,
    logger,
  );
  homeBatteryWatch.start();

  // 11d. Create Capacity Arbiter (spec 140) — single meter reader arbitrating
  // solar surplus between declared flexible loads. Default off; zero behavior
  // until `energy.arbiter.enabled` is set.
  // Spec 147/148 — persist the arbiter decision journal and signed surplus series
  // so the Energy timeline survives restarts. Purge BEFORE start().
  const arbiterJournalStore = new ArbiterJournalStore(db, logger);
  const arbiterSurplusStore = new ArbiterSurplusStore(db, logger);
  const purgedArbiterRows = arbiterJournalStore.purgeOlderThan();
  const purgedSurplusRows = arbiterSurplusStore.purgeOlderThan();
  const capacityArbiter = new CapacityArbiter(
    eventBus,
    settingsManager,
    equipmentManager,
    logger,
    config.shadowMode, // spec 124 — a shadow instance never arbitrates
    arbiterJournalStore, // spec 147 — history persistence (journal only)
    arbiterSurplusStore, // spec 148 — signed surplus/deficit series persistence
    sunlightManager, // spec 165 — daylight for the dormant read-model flag
  );
  capacityArbiter.start();

  // Spec 158 — daily rollup of the arbiter's own behaviour (short cycles,
  // granted time, missed surplus). Pure instrumentation: it reads the two
  // stores above and never touches the arbiter, so the raw 7-day journal stops
  // being the only record of how arbitration actually behaved.
  const arbiterMetricsStore = new ArbiterMetricsStore(db, logger);
  const purgedMetricsRows = arbiterMetricsStore.purgeOlderThan();
  const arbiterMetricsRollup = new ArbiterMetricsRollup(
    arbiterJournalStore,
    arbiterSurplusStore,
    arbiterMetricsStore,
    equipmentManager,
    settingsManager,
    logger,
  );
  arbiterMetricsRollup.start();

  // Spec 202 — the dated electricity prices. Every euro is computed at read
  // time from these versions. The first one is created here from the legacy
  // `energy.tariff` setting when the table is empty: at the upgrade, and after
  // the restore of a backup taken before spec 202.
  const tariffVersionStore = new TariffVersionStore(db, logger);
  tariffVersionStore.seedFromSetting(historyWriter.getTariffClassifier().getConfig());
  const contract = () =>
    resolveContract(
      settingsManager.get(CONTRACT_SETTING_KEY),
      historyWriter.getTariffClassifier().getConfig(),
      tariffVersionStore.all(),
    );

  // 11d-bis. Sowel gives the home battery its power (spec 273). Off by default.
  // Started once the battery's plugin is loaded, never in a shadow instance.
  const batteryControl = new BatteryControl(
    eventBus,
    settingsManager,
    equipmentManager,
    historyWriter.getTariffClassifier(),
    sendBatterySetpoint,
    () => contract().kva,
    logger,
  );

  // Spec 203 — the daily read of the electricity price file: the prices the
  // contract's supplier publishes become tariff versions, the past ones after
  // the user's confirmation. Started with the version checker, below.
  const priceFileSync = new PriceFileSync({
    settings: settingsManager,
    versions: tariffVersionStore,
    contract,
    eventBus,
    logger,
  });

  // Spec 200 — the arbiter's gain (solar used by the loads it switched on,
  // split by the tariff period of the minute), for the Energy Bilan page.
  // Reads the arbiter's public state only, like the metrics above.
  const arbiterGainStore = new ArbiterGainStore(db, logger);
  const arbiterGainMeter = new ArbiterGainMeter({
    arbiter: capacityArbiter,
    tariff: historyWriter.getTariffClassifier(),
    store: arbiterGainStore,
    settings: settingsManager,
    logger,
  });
  arbiterGainMeter.start();

  // 12. Create Recipe Manager
  const recipeManager = new RecipeManager(
    db,
    eventBus,
    equipmentManager,
    zoneManager,
    zoneAggregator,
    sunlightManager, // spec 126 — exposes ctx.helpers.getSunlight() to recipes
    historyWriter.getTariffClassifier(), // spec 138 — read-only ctx.helpers.getTariff()
    logger,
    config.shadowMode, // spec 124 — runtime gate on startInstance
    capacityArbiter, // spec 140 — ctx.helpers.energy claims
    influxClient, // spec 211 — read-only ctx.helpers.history
  );
  // All recipes are now external packages loaded by RecipeLoader

  // 12b. Create Notification Publisher Manager & Service
  const notificationPublisherManager = new NotificationPublisherManager(db, eventBus, logger);
  // Spec 127 — Web Push: per-user subscriptions + server-global VAPID keys.
  const pushSubscriptionManager = new PushSubscriptionManager(db, logger);
  const vapidKeys = ensureVapidKeys(settingsManager, logger);
  const userManager = new UserManager(db, logger);
  // Spec 188 O6 — a push is worded in its recipient's language preference.
  const languageOf = (userId: string) => userManager.getById(userId)?.preferences.language;
  const notificationPublishService = new NotificationPublishService(
    eventBus,
    notificationPublisherManager,
    equipmentManager,
    zoneAggregator,
    recipeManager,
    pushSubscriptionManager,
    vapidKeys,
    logger,
    languageOf,
  );
  // Spec 251 — the notifications turned on from a camera's page.
  const cameraNotifier = new CameraNotifier(
    eventBus,
    equipmentManager,
    new WebPushChannel(pushSubscriptionManager, vapidKeys, logger, languageOf),
    logger,
  );

  // 12c. Create MQTT Publish Service (needs RecipeManager)
  const mqttPublishService = new MqttPublishService(
    eventBus,
    mqttBrokerManager,
    mqttPublisherManager,
    equipmentManager,
    zoneAggregator,
    recipeManager,
    logger,
  );

  // 13. Create Mode Manager + Calendar Manager
  const modeManager = new ModeManager(db, eventBus, equipmentManager, recipeManager, logger);
  const calendarManager = new CalendarManager(db, eventBus, settingsManager, modeManager, logger);

  // 13b. Create Activity Buffer (spec 101) — depends on equipment / recipe / zone / sunlight managers
  // Spec 147 — persist the feed so it survives a restart.
  const activityStore = new ActivityStore(db, logger);
  const activityBuffer = new ActivityBuffer(
    eventBus,
    equipmentManager,
    recipeManager,
    zoneManager,
    sunlightManager,
    logger,
    activityStore, // spec 147 — history persistence
  );

  // 12b. Create Button Action Manager
  const buttonActionManager = new ButtonActionManager(
    db,
    eventBus,
    equipmentManager,
    modeManager,
    recipeManager,
    zoneManager,
    logger,
  );

  // 13. Create Auth modules (the user manager is created with the notification
  // service above, which words a push in its recipient's language)
  const mfaService = new MfaService(db, userManager, logger);
  const authService = new AuthService(db, userManager, mfaService, config.jwt, logger);

  // 13b. Audit logger (spec 113) — instantiate and purge entries > 365 days
  const auditLogger = new AuditLogger(db, logger);
  const purgedAuditRows = auditLogger.purgeOlderThan();
  if (purgedAuditRows > 0) {
    logger.info({ purged: purgedAuditRows }, "Audit log retention purge complete");
  }

  // Spec 147 — retention purge for the persisted activity feed (7 days), same
  // boot-time pattern as the audit log. The arbiter journal was already purged
  // above (before its start() so it seeds only within the retention window).
  const purgedActivityRows = activityStore.purgeOlderThan();
  if (
    purgedActivityRows > 0 ||
    purgedArbiterRows > 0 ||
    purgedSurplusRows > 0 ||
    purgedMetricsRows > 0
  ) {
    logger.info(
      {
        activity: purgedActivityRows,
        arbiter: purgedArbiterRows,
        surplus: purgedSurplusRows,
        arbiterMetrics: purgedMetricsRows,
      },
      "History retention purge complete",
    );
  }

  // 14. Create Package Manager + warm registry cache (await remote fetch before loading plugins)
  const packageManager = new PackageManager(db, logger);
  await packageManager.warmRegistryCache();

  const pluginLoader = new PluginLoader(
    packageManager,
    integrationRegistry,
    {
      logger,
      eventBus,
      settingsManager,
      deviceManager,
      sharedAccessFor: (pluginId) => createSharedAccessApi(sharedAccessManager, pluginId),
    },
    logger,
    config.shadowMode, // spec 124 — runtime gate on loadPlugin
  );
  // Spec 124 — loadAll iterates installed packages and calls
  // loadPlugin per id; the runtime gate would no-op every one of
  // them. Skip the whole pass to keep the boot log clean.
  await runUnlessShadow("pluginLoader.loadAll()", () => pluginLoader.loadAll());

  // 14b. Load external recipe packages (must be before recipeManager.init)
  const recipeLoader = new RecipeLoader(packageManager, recipeManager, logger);
  await runUnlessShadow("recipeLoader.loadAll()", () => recipeLoader.loadAll());

  // 14c. Create backup manager (used by routes and update manager)
  const backupManager = new BackupManager({
    db,
    influxClient,
    logger,
    dataDir: dirname(resolve(config.sqlite.path)),
  });

  // 14d. Create version checker + update manager
  const dockerHost = new DockerHost(logger);
  const updateManager = new UpdateManager(eventBus, backupManager, logger, dockerHost);
  // Refresh compose context once on startup so getComposeContext() is sync afterwards
  await updateManager.refreshComposeContext();
  const versionChecker = new VersionChecker(eventBus, updateManager, logger);

  // 14e. Managed services (spec 238). The manager keeps itself inert in shadow
  // mode; the catalog fetches only when someone reads it.
  const serviceCatalog = new ServiceCatalog(packageManager.getCurrentVersion(), logger);
  const serviceManager = new ServiceManager({
    db,
    docker: dockerHost,
    catalog: serviceCatalog,
    eventBus,
    logger,
    sowelId: identity.instanceId,
    shadowMode: config.shadowMode,
    snapshotDir: resolve(config.dataDir, "service-snapshots"),
    restoreDir: resolve(config.dataDir, SERVICE_RESTORE_SUBDIR),
    sowelPort: config.api.port,
    tokens: authService,
  });
  const capabilities = loadCapabilities(logger);
  const serviceWiring = new ServiceWiring({
    db,
    serviceManager,
    settingsManager,
    integrationRegistry,
    manifests: () => packageManager.getInstalledByType("integration").map((p) => p.manifest),
    capabilities,
    eventBus,
    logger,
  });
  serviceManager.attachWiring(serviceWiring);
  // Spec 243 — an integration and its services, set up in one go.
  const setupRunner = new SetupRunner({
    serviceManager,
    wiring: serviceWiring,
    settingsManager,
    integrationRegistry,
    manifests: () => packageManager.getInstalledByType("integration").map((p) => p.manifest),
    enabled: (id) => packageManager.getById(id)?.enabled !== false,
    load: (id) => pluginLoader.enable(id),
    offered: (id) => {
      const entry = packageManager.getStore().find((e) => e.id === id);
      // A personal package is only known once downloaded, and trusted by its fingerprint.
      if (!entry?.repo || entry.type === "recipe" || entry.tier === "personal") return undefined;
      return {
        manifest: entry,
        compatible: entry.compatible,
        ...(entry.isOfficial ? {} : { communityOwner: entry.repo.split("/")[0] }),
      };
    },
    installPackage: async ({ manifest }, confirmed) => {
      await pluginLoader.install(manifest.repo!, { confirmed });
    },
    settingInfo: (id, key) => packageManager.settingInfo(id, key),
    eventBus,
    logger,
  });
  backupManager.attachServices(serviceManager);
  integrationRegistry.setServiceDiagnosis((id) => serviceWiring.diagnose(id));

  // 15. Start Fastify server BEFORE integrations (UI available immediately)
  // Integrations start in background with staggered polling
  // PV production forecaster (spec 160). Inert until an equipment declares a
  // solar profile and a weather plugin publishes the hourly irradiance series.
  // Constructed here because the API routes need it; started at 18a-ter.
  const { PvForecaster } = await import("./energy/pv/pv-forecaster.js");
  const pvForecaster = new PvForecaster({
    db,
    logger,
    eventBus,
    influxClient,
    deviceManager,
    equipmentManager,
    settingsManager,
  });
  equipmentManager.registerComputedDataProvider((eqId) =>
    pvForecaster.getComputedDataForEquipment(eqId),
  );

  // Spec 191 — EV charge sessions. Built before the API server (its routes
  // read it); it only starts listening with the energy writers below.
  const evSessionTracker = new EvSessionTracker(
    eventBus,
    equipmentManager,
    historyWriter.getTariffClassifier(),
    new EvSessionStore(db),
    logger,
    // Spec 202 — a session is priced at read time, at the prices of its start day.
    { pricesOn: (day) => pricesOnOrNull(tariffVersionStore.all(), day) },
  );

  const server = await createServer({
    evSessionTracker,
    timedActionManager,
    sharedAccessManager,
    annexManager,
    annexDiscovery,
    serviceManager,
    serviceCatalog,
    serviceWiring,
    setupRunner,
    capabilities,
    pvForecaster,
    db,
    deviceManager,
    batteryMonitor,
    zoneManager,
    zoneAggregator,
    equipmentManager,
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
    batteryControl, // spec 273
    arbiterMetricsStore, // spec 158 — daily metrics read surface
    arbiterGain: { store: arbiterGainStore, meter: arbiterGainMeter }, // spec 200
    tariffVersions: tariffVersionStore, // spec 202
    priceFileSync, // spec 203
    backupManager,
    pendingRestore: new PendingRestore(config.dataDir),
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
    corsOrigins: config.cors.origins,
    trustedProxies: config.api.trustedProxies,
    shadowMode: config.shadowMode,
    takeoverPending: shouldPromptTakeover({
      takeoverPending: identity.takeoverPending,
      shadowModeFromEnv,
    }),
    confirmTakeover: () => {
      confirmTakeover({ settingsManager, dataDir: config.dataDir, logger });
    },
    requestRestart: (reason) => {
      logger.warn({ reason }, "Restarting (docker restart policy will bring the engine back)");
      // Routed through the controller rather than a bare process.exit: this is
      // the same bug class #696 fixes, and a takeover restart deserves the
      // clean sequence (buffered Influx points flushed, WAL checkpointed) just
      // as much as a SIGTERM does. The delay is preserved so the HTTP response
      // reaches the caller first.
      const t = setTimeout(() => shutdownController.handle("RESTART"), 500);
      t.unref?.();
    },
  });

  await server.listen({ port: config.api.port, host: config.api.host });
  logger.info(
    { port: config.api.port, host: config.api.host },
    `Sowel API listening on http://${config.api.host}:${config.api.port}`,
  );

  // 16. Start Sunlight Manager (before system.started so aggregation has sunlight data)
  sunlightManager.start();

  // 16a. Start Activity Buffer (after sunlightManager so it can read initial isDaylight)
  activityBuffer.start();

  // 16b. Start version checker (polls GitHub releases for updates)
  // Spec 124 — skip in shadow mode (no outbound, including GitHub).
  await runUnlessShadow("versionChecker.start()", () => versionChecker.start());

  // 16c. Spec 203 — the daily read of the price file. Its timers stay off in
  // shadow mode like every other outbound poll; « Vérifier maintenant » in the
  // settings still reads the file there, which is how a shadow is used to try
  // the retroactive fill on a copy of production.
  await runUnlessShadow("priceFileSync.start()", () => priceFileSync.start());

  // 17. Emit system started event (triggers zone aggregation compute)
  eventBus.emit({ type: "system.started" });
  if (restoreOutcome) raiseRestoreAlarm(eventBus, restoreOutcome);

  // 17. Recipe instances are NOT restored here. They start at the very end of
  // boot, once the integrations they drive can actually carry an order — see
  // "21. Restore recipe instances" below (issue #702).

  await runUnlessShadow("sharedAccessManager.start()", () => sharedAccessManager.start());
  // 17a-ter. Spec 230 — the links to the annexes. Off in shadow mode: a copy of
  // production must not take a live seat on the boxes with production's tokens.
  await runUnlessShadow("annexManager.start()", () => annexManager.start());
  // Spec 230 (FR13) — off in shadow mode too: a copy of production attaches no
  // box, so it does not listen for them; its form lists none.
  await runUnlessShadow("annexDiscovery.start()", () => annexDiscovery.start());

  // 17a-quater. Spec 238 — before the integrations: a broker or Zigbee2MQTT run
  // by Sowel is followed again, on a network Sowel has joined. Not awaited: a
  // slow Docker daemon must not hold the house back.
  void runUnlessShadow("serviceManager.start()", () => serviceManager.start()).catch((err) =>
    logger.error({ err }, "Managed services start failed"),
  );

  // 17b. Start pool runtime tracker (subscribes to equipment.data.changed)
  poolRuntimeTracker.start();

  // 17c. Start pool water temp tracker (gates water temp by filtration/mode)
  poolWaterTempTracker.start();

  // 17d. Start weather temp extremes tracker (spec 134)
  weatherTempExtremesTracker.start();

  // 18. Initialize history writer (connects to InfluxDB if configured, subscribes to events)
  historyWriter.init();

  // 18-ante. Home battery (spec 258): its energy per minute, from its power.
  // Before the household writer, which reads it: on a removal, the battery's
  // last minute must reach it while it still knows the battery.
  const homeBatteryIntegrator = new HomeBatteryIntegrator(
    eventBus,
    equipmentManager,
    influxClient,
    logger,
  );
  homeBatteryIntegrator.start();
  await runUnlessShadow("batteryControl.start()", () => batteryControl.start());
  // Spec 275: each of its reports, kept a year. After the regulation, whose
  // setpoint of the same moment it writes.
  const batteryRecorder = new BatteryRecorder(
    eventBus,
    equipmentManager,
    deviceManager,
    influxClient,
    () => batteryControl.getState().setpointW,
    logger,
  );
  await runUnlessShadow("batteryRecorder.start()", () => batteryRecorder.start());

  // 18-bis. Self-consumption writer: derives autoconso/injection from
  // Grid + Solar energy ticks AND owns the grid-side energy/hp/hc series,
  // writing the household-level equivalent so the consumption chart matches
  // the legacy Netatmo semantic (spec 086 step F). The HistoryWriter skips
  // those three aliases on the main_energy_meter whenever a production meter
  // or a home battery is configured — one writer per series, no upsert race.
  const selfConsumptionWriter = new SelfConsumptionWriter(
    eventBus,
    equipmentManager,
    influxClient,
    historyWriter.getTariffClassifier(),
    logger,
  );
  selfConsumptionWriter.init();

  // 18-ter. EV charge sessions (spec 191): live per-session accounting of the
  // charger against the grid meter, and attribution to a vehicle.
  try {
    evSessionTracker.start();
  } catch (err) {
    logger.warn({ err }, "EV session tracker start failed");
  }

  // 18a. Start Energy Aggregator
  const energyAggregator = new EnergyAggregator(equipmentManager, influxClient, eventBus, logger);
  await energyAggregator
    .start()
    .catch((err) => logger.warn({ err }, "Energy aggregator start failed"));

  // 18b. Power-only submeter integrator (Legrand GEM-style clamps that
  // expose `power` but not cumulative `energy`). Integrates W → Wh and
  // writes per-minute deltas attributed to the submeter equipment.
  const powerSubmeterIntegrator = new PowerSubmeterIntegrator(
    db,
    eventBus,
    equipmentManager,
    influxClient,
    logger,
  );
  powerSubmeterIntegrator.init();
  powerSubmeterIntegrator.start();
  equipmentManager.registerComputedDataProvider((eqId) =>
    powerSubmeterIntegrator.getComputedDataForEquipment(eqId),
  );

  // 18a-bis. Start Weather Aggregator (rain cumuls)
  const { WeatherAggregator } = await import("./weather/weather-aggregator.js");
  const weatherAggregator = new WeatherAggregator(equipmentManager, influxClient, eventBus, logger);
  await weatherAggregator
    .start()
    .catch((err) => logger.warn({ err }, "Weather aggregator start failed"));

  // 18a-ter. Start the PV production forecaster (spec 160). Constructed earlier,
  // since the API server needs it; the timers only begin here.
  try {
    pvForecaster.start();
  } catch (err) {
    logger.warn({ err }, "PV forecaster start failed");
  }

  // 18b. Initialize MQTT publish service (connects to MQTT broker, subscribes to events)
  // Spec 124 — skip in shadow mode; the service is monolithic and has
  // no runtime entry point, so the boot gate alone keeps it inert.
  await runUnlessShadow("mqttPublishService.init()", () => mqttPublishService.init());

  // 18c. Initialize notification publish service (subscribes to events)
  await runUnlessShadow("notificationPublishService.init()", () =>
    notificationPublishService.init(),
  );
  await runUnlessShadow("cameraNotifier.init()", () => cameraNotifier.init());

  // 18d. Timed actions (spec 174). Rehydrates the deadlines the previous run
  // owed: one still ahead is re-scheduled on its remainder, one that passed
  // during the outage is honoured once its integration connects (#1698). After
  // the notifications, so that an alarm raised here reaches the user, and
  // before the integrations start, so that every reading they bring is seen.
  await runUnlessShadow("timedActionManager.start()", () => timedActionManager.start());

  // 19. Initialize mode manager, calendar, and button actions
  modeManager.init();
  calendarManager.init();
  buttonActionManager.init();

  if (!userManager.hasUsers()) {
    logger.info("No users found — setup required. Navigate to the UI to create the first admin.");
  }

  logger.info("Sowel engine started successfully");

  // 20. Start all integrations in background with staggered polling
  // This runs after the server is listening — UI is already accessible
  integrationRegistry.startAll().catch((err) => {
    logger.error({ err }, "Failed to start integrations");
  });

  // 20b. Watch every plugin's connection status so the engine emits
  // system.integration.{connected,disconnected} itself (issue #702). The event
  // type existed and plugins were allowed to emit it, but nothing in core did,
  // so nothing could depend on it. The order confirmation tracker now does.
  integrationRegistry.startStatusWatch(eventBus);

  // Graceful shutdown — each step is isolated so one failure doesn't block the rest
  let shuttingDown = false;
  const shutdown = async () => {
    shuttingDown = true;
    const serviceDeadline = Date.now() + SERVICE_OPERATION_DEADLINE_MS;
    logger.info("Shutting down...");
    try {
      integrationRegistry.stopStatusWatch();
    } catch (err) {
      logger.error({ err }, "Error stopping integration status watch");
    }
    try {
      batteryControl.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping battery control");
    }
    try {
      capacityArbiter.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping capacity arbiter");
    }
    try {
      arbiterMetricsRollup.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping arbiter metrics rollup");
    }
    try {
      arbiterGainMeter.stop(); // spec 200 — flushes the pending gain
    } catch (err) {
      logger.error({ err }, "Error stopping arbiter gain meter");
    }
    try {
      sunlightManager.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping sunlight manager");
    }
    try {
      priceFileSync.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping price file sync");
    }
    try {
      activeAlarms.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping active alarm tracker");
    }
    try {
      versionChecker.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping version checker");
    }
    try {
      calendarManager.stopAll();
    } catch (err) {
      logger.error({ err }, "Error stopping calendar manager");
    }
    try {
      recipeManager.stopAll();
    } catch (err) {
      logger.error({ err }, "Error stopping recipe manager");
    }
    try {
      poolRuntimeTracker.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping pool runtime tracker");
    }
    try {
      orderConfirmationTracker.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping order confirmation tracker");
    }
    try {
      timedActionManager.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping timed action manager");
    }
    try {
      // Spec 181 — answers the held failures and refuses the queued presses.
      sharedAccessManager.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping shared access manager");
    }
    try {
      serviceManager.stop(); // the services themselves keep running
    } catch (err) {
      logger.error({ err }, "Error stopping service manager");
    }
    try {
      // Spec 230 — closes the sockets and the reconnection timers of the annexes.
      annexManager.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping annex manager");
    }
    try {
      // Spec 230 — the mirror's debounce, retry and offline timers.
      annexMirror.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping annex mirror");
    }
    try {
      // Spec 230 (slice D) — the automations reader's wait and retry timers.
      annexAutomations.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping annex automations reader");
    }
    try {
      // Spec 230 (slice E) — the mDNS socket and its interface timer.
      annexDiscovery.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping annex discovery");
    }
    // #792 — must run before `db.close()`. destroy() does two things that both
    // matter here: it clears the 200ms debounce and the 60s tick, and it
    // unsubscribes from the event bus. The unsubscribe is the important half:
    // without it the tracker keeps arming fresh timers from live device
    // traffic for the whole shutdown, which is not instant (it awaits the MQTT
    // publisher, Influx, the HTTP server, and a per-plugin stop race below).
    // Any timer that survives into `db.close()` crashes in recompute().
    try {
      equipmentStatusTracker.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping equipment status tracker");
    }
    // Same class of defect as #792, found by the shutdown-completeness guard.
    // These three own no timer, so they cannot fire late on their own, but they
    // stay subscribed to the event bus and their handlers read the database.
    // An event emitted while the engine is tearing down would run them, and
    // there is no reason to keep listening once shutdown has started.
    try {
      buttonActionManager.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping button action manager");
    }
    try {
      zoneAggregator.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping zone aggregator");
    }
    try {
      equipmentManager.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping equipment manager");
    }
    try {
      batteryMonitor.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping battery monitor");
    }
    try {
      poolWaterTempTracker.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping pool water temp tracker");
    }
    try {
      weatherTempExtremesTracker.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping weather temp extremes tracker");
    }

    // Its own try: sharing one with another tracker means a throw there skips
    // this stop entirely, and the pending training hour is lost with it.
    try {
      pvForecaster.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping PV forecaster");
    }
    try {
      notificationPublishService.destroy();
      cameraNotifier.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping notification publish service");
    }
    try {
      await mqttPublishService.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping MQTT publish service");
    }
    try {
      historyWriter.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping history writer");
    }
    try {
      batteryRecorder.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping battery recorder");
    }
    try {
      homeBatteryWatch.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping home battery watch");
    }
    try {
      // Before the household writer, which takes the battery's last minute.
      homeBatteryIntegrator.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping home battery integrator");
    }
    try {
      selfConsumptionWriter.destroy();
    } catch (err) {
      logger.error({ err }, "Error stopping self-consumption writer");
    }
    try {
      powerSubmeterIntegrator.flushAll();
      powerSubmeterIntegrator.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping power submeter integrator");
    }
    try {
      evSessionTracker.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping EV session tracker");
    }
    try {
      energyAggregator.stop();
    } catch (err) {
      logger.error({ err }, "Error stopping energy aggregator");
    }
    try {
      await influxClient.disconnect();
    } catch (err) {
      logger.error({ err }, "Error disconnecting InfluxDB");
    }
    try {
      // It writes to the database, the plugins and the log, all closed below.
      if (!(await serviceManager.settled(Math.max(0, serviceDeadline - Date.now())))) {
        logger.warn(
          { timeoutMs: SERVICE_OPERATION_DEADLINE_MS },
          "Service operation still running, cut short by the shutdown",
        );
      }
    } catch (err) {
      logger.error({ err }, "Error waiting for the running service operation");
    }
    try {
      await server.close();
    } catch (err) {
      logger.error({ err }, "Error closing HTTP server");
    }
    let batteryIntegrationId: string | null = null;
    try {
      batteryIntegrationId = equipmentManager.batteryIntegrationId();
    } catch (err) {
      logger.error({ err }, "Could not tell which integration commands the battery");
    }
    try {
      // Bounded on purpose. `stopAll()` awaits each plugin in sequence with no
      // per-plugin limit, and it runs BEFORE `db.close()`. A plugin stalling on
      // a socket to a broker that has gone away (exactly what a `docker compose
      // stop` produces) would otherwise eat the whole shutdown budget, the
      // watchdog would hard-exit, and the WAL checkpoint this fix exists to
      // guarantee still would not happen. Losing a clean plugin stop is the
      // cheaper failure. Not reordered ahead of `db.close()`: plugins can write
      // settings while stopping.
      await Promise.race([
        // Spec 273 — the battery first: it would keep its last power for ever.
        integrationRegistry.stopAll(batteryIntegrationId),
        new Promise<void>((resolve) => {
          const t = setTimeout(() => {
            logger.warn({ timeoutMs: INTEGRATION_STOP_TIMEOUT_MS }, "Integration stop timed out");
            resolve();
          }, INTEGRATION_STOP_TIMEOUT_MS);
          t.unref?.();
        }),
      ]);
    } catch (err) {
      logger.error({ err }, "Error stopping integrations");
    }
    try {
      db.close();
    } catch (err) {
      logger.error({ err }, "Error closing database");
    }
    logger.info("Shutdown complete");
    await logHandle.close();
  };

  // Hand the sequence to the listener registered at the top of boot. The
  // controller owns the exit, so `shutdown` no longer calls process.exit
  // itself — that is what lets it be awaited to completion.
  shutdownController.setGraceful(shutdown, logger);

  // 21. Restore recipe instances (spec 124 — never on a shadow).
  //
  // Last step of boot, and deliberately after the shutdown handler is wired:
  // an instance evaluates as soon as it starts and dispatches orders straight
  // away, so starting it before its integration is reachable guaranteed a lost
  // command on every single restart (issue #702).
  //
  // The server has been listening since step 15 and the recipe packages were
  // loaded at step 14b, so recipes stay listed and editable throughout. What
  // does wait is running-instance state: a recipe action posted during this
  // window is rejected with "Instance not running" until init() has run.
  await runUnlessShadow("recipeManager.init()", async () => {
    const { pending } = await integrationRegistry.waitForConnections(
      RECIPE_START_READINESS_TIMEOUT_MS,
    );
    if (pending.length > 0) {
      logger.warn(
        { integrations: pending, timeoutMs: RECIPE_START_READINESS_TIMEOUT_MS },
        "Starting recipes before every integration is connected — orders to these will be held and replayed",
      );
    }
    // The wait is long enough that a shutdown can land inside it.
    if (shuttingDown) {
      logger.info("Shutdown started during the readiness wait — not restoring recipe instances");
      return;
    }
    recipeManager.init();
  });
}

main().catch((err) => {
  // Use stderr JSON as last resort — logger may not be initialized yet
  const entry = {
    level: "fatal",
    time: new Date().toISOString(),
    msg: "Fatal error",
    err: String(err),
  };
  process.stderr.write(JSON.stringify(entry) + "\n");
  process.exit(1);
});
