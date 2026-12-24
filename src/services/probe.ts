import { connect as connectTcp } from "node:net";
import mqtt from "mqtt";
import type { CapabilityInfo, ProbeResult } from "../shared/types.js";

const PROBE_TIMEOUT_MS = 5_000;
/** CONNACK codes of MQTT 3.1.1 (4, 5) and 5 (134, 135): who we are is refused. */
const MQTT_REFUSED = new Set([4, 5, 134, 135]);

/** One try, once, at the address of a service (spec 243, FR7). Never throws. */
export async function probe(
  info: CapabilityInfo | undefined,
  values: Record<string, string>,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<ProbeResult> {
  if (!info?.probe) return "unknown";
  const address = (values[info.probe.url] ?? "").trim();
  try {
    switch (info.probe.kind) {
      case "mqtt":
        return await probeMqtt(address, values, timeoutMs);
      case "http":
        return await probeHttp(address, timeoutMs);
      case "tcp":
        return await probeTcp(address, timeoutMs);
    }
  } catch (err) {
    return (err as { code?: string }).code === "ERR_INVALID_URL" ? "malformed" : "unreachable";
  }
}

function probeMqtt(
  address: string,
  values: Record<string, string>,
  timeoutMs: number,
): Promise<ProbeResult> {
  const { protocol, hostname } = new URL(address);
  if (!hostname || !/^(mqtts?|wss?|tcp|ssl):$/.test(protocol)) {
    return Promise.resolve("malformed");
  }
  return new Promise((resolve) => {
    const client = mqtt.connect(address, {
      clientId: `sowel-probe-${Math.random().toString(16).slice(2, 10)}`,
      ...(values.username ? { username: values.username } : {}),
      ...(values.password ? { password: values.password } : {}),
      reconnectPeriod: 0,
      connectTimeout: timeoutMs,
    });
    const answer = (result: ProbeResult) => {
      clearTimeout(timer);
      // An error after the answer has nobody left to tell.
      client.removeAllListeners();
      client.on("error", () => {});
      client.end(true);
      resolve(result);
    };
    const timer = setTimeout(() => answer("unreachable"), timeoutMs);
    client.once("connect", () => answer("ok"));
    client.once("close", () => answer("unreachable"));
    client.once("error", (err) =>
      answer(MQTT_REFUSED.has((err as { code?: number }).code ?? 0) ? "refused" : "unreachable"),
    );
  });
}

async function probeHttp(address: string, timeoutMs: number): Promise<ProbeResult> {
  if (!/^https?:$/.test(new URL(address).protocol)) return "malformed";
  const res = await fetch(address, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
  await res.body?.cancel();
  return res.status === 401 || res.status === 403 ? "refused" : "ok";
}

function probeTcp(address: string, timeoutMs: number): Promise<ProbeResult> {
  const { hostname, port } = new URL(address.includes("://") ? address : `tcp://${address}`);
  if (!port || !hostname) return Promise.resolve("malformed");
  return new Promise((resolve) => {
    const socket = connectTcp({ host: hostname, port: Number(port), timeout: timeoutMs });
    const answer = (result: ProbeResult) => {
      socket.destroy();
      resolve(result);
    };
    socket.once("connect", () => answer("ok"));
    socket.once("timeout", () => answer("unreachable"));
    socket.once("error", () => answer("unreachable"));
  });
}
