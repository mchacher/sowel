#!/usr/bin/env node
// Measures how long Netatmo takes to deliver a camera event to a webhook.
// See docs/planning/2026-12-24-netatmo-webhooks.md, section 7.
//
// It runs on its own, away from any Sowel instance, with its own Netatmo
// application: Netatmo keeps one webhook per application, and bans the
// application for a day after repeated failures.
//
//   NETATMO_CLIENT_ID=... NETATMO_CLIENT_SECRET=... node scripts/netatmo-webhook-delay.mjs [minutes]
//
// The application's redirect URI must be http://localhost:8799/callback.
// The public address comes from PUBLIC_URL (https, forwarded to port 8799), or
// from a temporary Cloudflare tunnel when `cloudflared` is installed.
//
// Each webhook is matched by id with the event in `getevents`, which gives the
// time of the detection. At the end (or on Ctrl-C) the webhook is removed and
// the delays are printed. The raw messages go to a private file: they hold
// links to pictures of the home.

import { spawn } from "node:child_process";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { NETATMO_CLIENT_ID: clientId, NETATMO_CLIENT_SECRET: clientSecret } = process.env;
const API = process.env.NETATMO_API ?? "https://api.netatmo.com"; // another value is for a dry run
const PORT = Number(process.env.PORT ?? 8799);
const EVENTS_EVERY_MS = Number(process.env.EVENTS_EVERY_S ?? 120) * 1000;
const minutes = Number(process.argv[2] ?? 60);
const SCOPES = ["camera", "presence", "camerapro", "cameraextnoc2"]
  .map((f) => `read_${f}`)
  .join(" ");
const DETECTIONS = new Set(["human", "person", "animal", "vehicle", "movement"]);

if (!clientId || !clientSecret || !(minutes > 0)) {
  console.error("Set NETATMO_CLIENT_ID and NETATMO_CLIENT_SECRET, and give a number of minutes.");
  process.exit(1);
}

const redirectUri = `http://localhost:${PORT}/callback`;
const state = randomBytes(16).toString("hex");
const hookPath = `/hook/${randomBytes(16).toString("hex")}`;
const rawFile = join(mkdtempSync(join(tmpdir(), "netatmo-webhook-")), "messages.jsonl");
const say = (text) => console.log(`${new Date().toLocaleTimeString("fr-FR")}  ${text}`);

let token = null;
let homeId = null;
let publicUrl = process.env.PUBLIC_URL?.replace(/\/+$/, "") ?? null;
let tunnel = null;
let registered = false;
let startedAt = 0;
let stopping = false;
const names = new Map(); // module id -> camera name
const events = new Map(); // event or subevent id -> { at, type, camera }
const arrivals = new Map(); // id -> { at, pushType, copies }
const others = new Map(); // push type without a matching event -> count
let refused = 0;

async function call(path, init = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...init.headers },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${text}`);
  return text ? JSON.parse(text) : {};
}

const form = (values) => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(values).toString(),
});

function signed(raw, header) {
  const expected = createHmac("sha256", clientSecret).update(raw).digest();
  const given = Buffer.from(String(header ?? ""), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function onMessage(raw, signature, at) {
  if (!signed(raw, signature)) {
    refused++;
    say("message with a wrong signature, ignored");
    return 401;
  }
  let message;
  try {
    message = JSON.parse(raw.toString("utf8"));
  } catch {
    return 400;
  }
  appendFileSync(rawFile, `${JSON.stringify({ at: new Date(at).toISOString(), message })}\n`, {
    mode: 0o600,
  });
  const pushType = message.push_type ?? "?";
  const ids = [
    message.subevent_id,
    message.event_id,
    ...(message.event_list ?? []).map((e) => e?.id),
  ];
  const known = ids.filter(Boolean);
  for (const id of known) {
    const seen = arrivals.get(id);
    if (seen) seen.copies++;
    else arrivals.set(id, { at, pushType, copies: 1 });
  }
  if (known.length === 0) others.set(pushType, (others.get(pushType) ?? 0) + 1);
  const picture = message.snapshot_url || message.vignette_url ? ", with a picture" : "";
  say(`received ${pushType} ${names.get(message.camera_id ?? message.device_id) ?? ""}${picture}`);
  return 200;
}

async function readEvents() {
  const res = await call("/api/getevents", form({ home_id: homeId }));
  for (const event of res.body?.home?.events ?? []) {
    const parts = event.subevents?.length ? event.subevents : [event];
    for (const part of parts) {
      const at = part.time * 1000;
      if (at < startedAt) continue;
      events.set(part.id, {
        at,
        type: part.type,
        camera: names.get(event.module_id) ?? "?",
        parent: event.id,
      });
    }
  }
}

function report() {
  const rows = [...events.entries()]
    .filter(([, e]) => DETECTIONS.has(e.type))
    .map(([id, e]) => ({ ...e, arrival: arrivals.get(id) ?? arrivals.get(e.parent) }))
    .sort((a, b) => a.at - b.at);
  const delays = rows.filter((r) => r.arrival).map((r) => (r.arrival.at - r.at) / 1000);
  const sorted = [...delays].sort((a, b) => a - b);
  const rank = (q) =>
    sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)].toFixed(0);
  console.log("\nDetections");
  for (const r of rows) {
    const delay = r.arrival
      ? `${((r.arrival.at - r.at) / 1000).toFixed(0)} s (${r.arrival.pushType})`
      : "never received";
    console.log(
      `  ${new Date(r.at).toLocaleTimeString("fr-FR")}  ${r.camera}  ${r.type}  ${delay}`,
    );
  }
  console.log(
    `\n${rows.length} detections, ${delays.length} received by webhook, ${rows.length - delays.length} missing`,
  );
  if (sorted.length > 0) {
    const fast = sorted.filter((d) => d <= 30).length;
    console.log(`delay: median ${rank(0.5)} s, 90 % under ${rank(0.9)} s, longest ${rank(1)} s`);
    console.log(`within 30 s: ${fast} of ${rows.length}`);
  }
  const unmatched = [...arrivals.keys()].filter(
    (id) => !events.has(id) && ![...events.values()].some((e) => e.parent === id),
  );
  console.log(
    `messages whose id is not in getevents: ${unmatched.length}, wrong signatures: ${refused}`,
  );
  console.log(`sent more than once: ${[...arrivals.values()].filter((a) => a.copies > 1).length}`);
  if (others.size > 0)
    console.log(`other messages: ${[...others].map(([k, n]) => `${k} (${n})`).join(", ")}`);
  console.log(`raw messages (private): ${rawFile}`);
}

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  if (registered) {
    await readEvents().catch((err) => say(`last read failed: ${err.message}`));
    await call("/webhooks/v1", { method: "DELETE" }).then(
      () => say("webhook removed"),
      (err) => say(`webhook NOT removed, delete it on dev.netatmo.com: ${err.message}`),
    );
    report();
  }
  tunnel?.kill();
  server.close();
  process.exit(code);
}

async function begin(code) {
  const res = await fetch(
    `${API}/oauth2/token`,
    form({
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      scope: SCOPES,
    }),
  );
  if (!res.ok) throw new Error(`sign-in refused (${res.status}): ${await res.text()}`);
  token = (await res.json()).access_token; // valid 3 hours
  const home = (await call("/api/homesdata", form({}))).body.homes[0];
  homeId = home.id;
  for (const m of home.modules ?? []) names.set(m.id, m.name ?? m.id);

  // One webhook per application: never replace one that is already in use.
  await call("/webhooks/v1", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: `${publicUrl}${hookPath}` }),
  });
  registered = true;
  startedAt = Date.now();
  say(
    `webhook registered, listening for ${minutes} min. It can take 2 min to start. Walk past the cameras.`,
  );
  setInterval(
    () => void readEvents().catch((err) => say(`getevents failed: ${err.message}`)),
    EVENTS_EVERY_MS,
  );
  setTimeout(() => void stop(), minutes * 60_000);
}

const server = createServer((req, res) => {
  const at = Date.now();
  const url = new URL(req.url, "http://localhost");
  const answer = (status, text = "") =>
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }).end(text);
  if (req.method === "GET" && url.pathname === "/callback") {
    if (token || url.searchParams.get("state") !== state || !url.searchParams.get("code"))
      return answer(400, "Refused");
    answer(200, "Signed in. Go back to the terminal.");
    begin(url.searchParams.get("code")).catch((err) => {
      say(err.message);
      void stop(1);
    });
    return;
  }
  if (req.method !== "POST" || url.pathname !== hookPath) return answer(404);
  const chunks = [];
  let size = 0;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > 1_000_000) return req.destroy();
    chunks.push(chunk);
  });
  req.on("end", () =>
    answer(onMessage(Buffer.concat(chunks), req.headers["x-netatmo-secret"], at)),
  );
});

function openTunnel() {
  return new Promise((resolve, reject) => {
    tunnel = spawn("cloudflared", ["tunnel", "--url", `http://localhost:${PORT}`]);
    tunnel.on("error", () =>
      reject(new Error("Set PUBLIC_URL, or install cloudflared (brew install cloudflared).")),
    );
    tunnel.on("exit", () => !stopping && reject(new Error("cloudflared stopped")));
    tunnel.stderr.on("data", (data) => {
      const found = String(data).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (found) resolve(found[0]);
    });
    setTimeout(() => reject(new Error("cloudflared gave no address after 30 s")), 30_000).unref();
  });
}

process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
server.listen(PORT, "127.0.0.1", async () => {
  try {
    publicUrl ??= await openTunnel();
  } catch (err) {
    say(err.message);
    return stop(1);
  }
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: SCOPES,
    state,
    response_type: "code",
  });
  say("open this page and accept:");
  console.log(`\n${API}/oauth2/authorize?${query}\n`);
});
