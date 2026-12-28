/**
 * A plugin as it was published before the version under trial. It stands for any
 * of them: `fleet.json`, beside it, holds what that plugin declares, with the
 * category names of its time. It speaks when the trial says so, and hands over
 * every order it receives.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function createPlugin({ deviceManager, pluginDir }) {
  const { id } = JSON.parse(readFileSync(join(pluginDir, "manifest.json"), "utf8"));
  const fleet = JSON.parse(readFileSync(join(pluginDir, "fleet.json"), "utf8"));
  let started = false;

  const declare = () => {
    for (const { name, data, orders, model, ieeeAddress } of fleet) {
      deviceManager.upsertFromDiscovery(id, id, {
        friendlyName: name,
        ...(ieeeAddress ? { ieeeAddress } : {}),
        ...(model ? { model } : {}),
        data,
        orders,
      });
    }
  };
  const send = (name, payload) => deviceManager.updateDeviceData(id, name, payload);

  const onMessage = (message) => {
    if (!started) return;
    if (message.declare) declare();
    if (message.report) {
      for (const device of fleet) {
        const payload = message.report === "on" ? device.on : { ...device.on, ...device.off };
        if (Object.keys(payload).length > 0) send(device.name, payload);
      }
    }
    if (message.send?.plugin === id) send(message.send.device, message.send.payload);
  };

  return {
    id,
    name: id,
    description: "Stands for the published plugin",
    icon: "Box",
    getStatus: () => (started ? "connected" : "disconnected"),
    isConfigured: () => true,
    getSettingsSchema: () => [],
    async start() {
      if (started) return;
      started = true;
      process.on("message", onMessage);
    },
    async stop() {
      started = false;
      process.off("message", onMessage);
    },
    async executeOrder(device, key, value) {
      process.send({ order: { plugin: id, device: device.name, key, value } });
      // A real device reports what it was told: same key, same words.
      const known = fleet.find((d) => d.name === device.sourceDeviceId);
      const reading = known?.data.find((d) => d.key === key);
      if (reading && value !== undefined && value !== null) {
        setImmediate(() => started && send(known.name, { [key]: value }));
      }
    },
  };
}
