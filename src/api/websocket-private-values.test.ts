import { describe, it, expect, afterEach, beforeEach } from "vitest";
import Database from "better-sqlite3";
import Fastify, { type FastifyInstance } from "fastify";
import websocketPlugin from "@fastify/websocket";
import { WebSocket } from "ws";
import { registerWebSocket } from "./websocket.js";
import type { AuthService } from "../auth/auth-service.js";
import type { LogRingBuffer } from "../core/log-buffer.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { DeviceManager } from "../devices/device-manager.js";
import { EquipmentManager } from "../equipments/equipment-manager.js";
import { IntegrationRegistry } from "../integrations/integration-registry.js";
import { PRIVATE_VALUE } from "../shared/private-values.js";
import type { EngineEvent } from "../shared/types.js";
import { applyMigrations } from "../test-helpers/migrations.js";

// Issue #1528: the camera address an integration reports goes to the server's
// own consumers, never to a client, an admin included.
const logger = createLogger("silent").logger;
const ADDRESS = "https://relay.example.invalid/abc/live/snapshot.jpg";

describe("private values over the WebSocket", () => {
  let db: Database.Database;
  let app: FastifyInstance;
  let devices: DeviceManager;
  let equipments: EquipmentManager;
  let inside: EngineEvent[];
  let port: number;

  beforeEach(async () => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    applyMigrations(db);
    const bus = new EventBus(logger);
    inside = [];
    bus.on((e) => inside.push(e));
    devices = new DeviceManager(db, bus, logger);
    equipments = new EquipmentManager(db, bus, new IntegrationRegistry(logger), devices, logger);
    devices.upsertFromDiscovery("cams", "cams", {
      friendlyName: "garage",
      data: [
        { key: "snapshot_url", type: "text", category: "camera_snapshot_url" },
        { key: "monitoring", type: "boolean", category: "camera_monitoring" },
      ],
      orders: [],
    });
    db.prepare("INSERT INTO zones (id, name) VALUES ('z', 'Garage')").run();
    const device = devices.getAllWithData()[0];
    const camera = equipments.create({ name: "Cam", type: "camera", zoneId: "z" });
    for (const d of device.data) equipments.addDataBinding(camera.id, d.id, d.key);

    app = Fastify({ logger: false });
    await app.register(websocketPlugin);
    registerWebSocket(app, {
      eventBus: bus,
      authService: {
        verifyApiToken: (token: string) => ({ userId: "u", role: token.slice(4) }),
        onSessionsRevoked: () => () => {},
        onApiTokenRevoked: () => () => {},
      } as unknown as AuthService,
      logBuffer: { subscribe: () => () => {} } as unknown as LogRingBuffer,
      logger,
      corsOrigins: [],
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    port = (app.server.address() as { port: number }).port;
  });

  afterEach(async () => {
    await app.close();
    equipments.destroy();
    db.close();
  });

  it.each(["admin", "standard"])("masks the address for a %s client", async (role) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, [`bearer.swl_${role}`]);
    let raw = "";
    ws.on("message", (m) => (raw += String(m)));
    await new Promise((resolve) => ws.once("open", resolve));
    ws.send(JSON.stringify({ type: "subscribe", topics: ["devices", "equipments"] }));
    ws.send(JSON.stringify({ type: "ping" }));
    await expect.poll(() => raw).toContain("pong"); // the subscription is in place

    devices.updateDeviceData("cams", "garage", { snapshot_url: ADDRESS });
    devices.updateDeviceData("cams", "garage", { snapshot_url: `${ADDRESS}?2`, monitoring: true });
    await expect.poll(() => raw, { timeout: 3000 }).toContain('"alias":"monitoring","value":true');
    ws.close();

    expect(raw).not.toContain("relay.example.invalid");
    expect(raw.split(`"value":"${PRIVATE_VALUE}","previous":"${PRIVATE_VALUE}"`)).toHaveLength(3);
    // The server's own consumers still get it.
    const own = inside.filter((e) => e.type === "equipment.data.changed");
    expect(own.map((e) => e.value)).toContain(ADDRESS);
  });
});
