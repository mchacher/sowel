import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { CapacityArbiter, trimmedMedian } from "./capacity-arbiter.js";
import { EventBus } from "../core/event-bus.js";
import { RETRY_CHANNEL } from "../equipments/order-confirmation-tracker.js";
import type {
  ArbiterDecision,
  ArbiterDecisionKind,
  CapacityClaimHandle,
  CapacityClaimRequest,
  EnergyLoadProfile,
  EngineEvent,
  Equipment,
  EquipmentType,
} from "../shared/types.js";

// ============================================================
// Harness — fake settings + equipment manager, real EventBus.
// Meter convention: value is SIGNED grid power (+import / −export),
// so feedMeter(-1000) means "exporting 1 kW".
// ============================================================

const silentLogger = {
  child: () => silentLogger,
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  trace: () => {},
  fatal: () => {},
} as never;

interface FakeEquipment extends Equipment {
  energyProfile?: EnergyLoadProfile;
}

function makeHarness(opts?: {
  priority?: string[];
  settings?: Record<string, string>;
  profiles?: Record<string, EnergyLoadProfile | undefined>;
  bindings?: Record<string, Array<{ alias: string; category: string; value?: unknown }>>;
  shadow?: boolean;
  /** Seed a fake persisted journal store (#543 restart tests). Entries must be
   *  chronological; the fake mimics ArbiterJournalStore ordering (loadRecent =
   *  most recent `limit` ascending, range = ascending within [from, to]). */
  journal?: ArbiterDecision[];
  /** Spec 165 — daylight for the dormant flag. `undefined` injects no sun
   *  source at all, which is the pre-165 shape and must never read dormant. */
  daylight?: boolean | null;
  /** Spec 197 — daylight at a past instant, for the history's night rule. */
  sunAt?: (at: number) => boolean | null;
}) {
  const settingsMap = new Map<string, string>(
    Object.entries({
      "energy.arbiter.enabled": "true",
      "energy.arbiter.priority": JSON.stringify(opts?.priority ?? ["pac", "pump", "heater"]),
      // smoothing 1 s: the EMA settles within one 10 s tick, so tests reason
      // about holds, not about filter convergence.
      "energy.arbiter.smoothingS": "1",
      ...(opts?.settings ?? {}),
    }),
  );
  const settingsManager = {
    get: (k: string) => settingsMap.get(k),
    set: (k: string, v: string) => settingsMap.set(k, v),
  } as never;

  const base = (id: string, name: string, type: string): FakeEquipment =>
    ({
      id,
      name,
      zoneId: "z",
      type,
      enabled: true,
      createdAt: "",
      updatedAt: "",
    }) as FakeEquipment;

  const profiles: Record<string, EnergyLoadProfile | undefined> = {
    pac: { class: "comfort", nominalPowerW: 2000, minOnS: 900, minOffS: 600 },
    pump: { class: "deferrable", nominalPowerW: 600, minOnS: 900, minOffS: 300 },
    heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 300, minOffS: 300 },
    ...(opts?.profiles ?? {}),
  };

  const equipments = new Map<string, FakeEquipment>([
    ["grid", base("grid", "Shelly Grid", "main_energy_meter")],
    ["solar", base("solar", "Shelly Solar", "energy_production_meter")],
    ["pac", { ...base("pac", "PAC", "thermostat"), energyProfile: profiles.pac }],
    ["pump", { ...base("pump", "Pompe Piscine", "pool_pump"), energyProfile: profiles.pump }],
    [
      "heater",
      { ...base("heater", "Chauffe-eau", "water_heater"), energyProfile: profiles.heater },
    ],
    ["lamp", base("lamp", "Lampe", "light_onoff")],
  ]);

  // Loads expose their power measurement plus a conventional "state" binding
  // (plugs/switches categorise state as generic) — isStateAlias resolves the
  // latter, so feedState() drives the arbiter's on/off observation (#535).
  const bindings = new Map<string, Array<{ alias: string; category: string; value?: unknown }>>([
    ["grid", [{ alias: "power", category: "power" }]],
    [
      "pac",
      [
        { alias: "power", category: "power" },
        { alias: "state", category: "generic" },
      ],
    ],
    [
      "pump",
      [
        { alias: "power", category: "power" },
        { alias: "state", category: "generic" },
      ],
    ],
    [
      "heater",
      [
        { alias: "power", category: "power" },
        { alias: "state", category: "generic" },
      ],
    ],
  ]);
  for (const [id, list] of Object.entries(opts?.bindings ?? {})) bindings.set(id, list);

  const learnedCalls: Array<{ id: string; watts: number; runs: number }> = [];
  const equipmentManager = {
    getById: (id: string) => equipments.get(id) ?? null,
    getAll: () => [...equipments.values()],
    getDataBindingsWithValues: (id: string) => bindings.get(id) ?? [],
    setEnergyProfileLearned: (
      id: string,
      learned: { watts: number; atIso: string; runs: number },
    ) => {
      learnedCalls.push({ id, watts: learned.watts, runs: learned.runs });
      const e = equipments.get(id);
      if (e?.energyProfile) e.energyProfile = { ...e.energyProfile, learned };
    },
  } as never;

  const eventBus = new EventBus(silentLogger);
  const events: EngineEvent[] = [];
  eventBus.on((e) => {
    if (e.type.startsWith("energy.")) events.push(e);
  });

  // The arbiter gets a capturing logger so tests can observe behavior that
  // has no other public surface (#543 — the deleted-equipment skip).
  const logLines: Array<{ ctx: unknown; msg: string | undefined }> = [];
  const capturingLogger = {
    child: () => capturingLogger,
    info: (ctx: unknown, msg?: string) => logLines.push({ ctx, msg }),
    warn: () => {},
    error: () => {},
    debug: () => {},
    trace: () => {},
    fatal: () => {},
  } as never;

  const journalRows: ArbiterDecision[] = [...(opts?.journal ?? [])];
  const journalStore = opts?.journal
    ? ({
        insert: (d: ArbiterDecision) => journalRows.push(d),
        loadRecent: (limit: number) => journalRows.slice(-limit),
        range: (fromIso: string, toIso: string) =>
          journalRows.filter((d) => d.atIso >= fromIso && d.atIso <= toIso),
        purgeOlderThan: () => 0,
      } as never)
    : undefined;

  let daylight = opts?.daylight ?? null;
  const sunlight =
    opts?.daylight === undefined
      ? undefined
      : ({
          getSunlightData: () => ({
            sunrise: null,
            sunset: null,
            isDaylight: opts?.sunAt ? opts.sunAt(Date.now()) : daylight,
          }),
          // Spec 197 — history asks about past instants; the fake sun answers
          // the current setting, or `sunAt` when a test draws a day.
          isDaylightAt: (at: number) => (opts?.sunAt ? opts.sunAt(at) : daylight),
        } as never);
  /** Move the sun without touching the meter (spec 165 review — sunset alone
   *  must reach an open tab). */
  const setDaylight = (v: boolean | null) => {
    daylight = v;
  };

  const arbiter = new CapacityArbiter(
    eventBus,
    settingsManager,
    equipmentManager,
    capturingLogger,
    opts?.shadow ?? false,
    journalStore,
    undefined, // surplus store
    sunlight, // spec 165
  );
  arbiter.start();

  const feedMeter = (signedW: number) =>
    eventBus.emit({
      type: "equipment.data.changed",
      equipmentId: "grid",
      alias: "power",
      value: signedW,
      previous: null,
    });
  const feedLoadPower = (equipmentId: string, w: number) =>
    eventBus.emit({
      type: "equipment.data.changed",
      equipmentId,
      alias: "power",
      value: w,
      previous: null,
    });
  const feedState = (equipmentId: string, on: boolean) =>
    eventBus.emit({
      type: "equipment.data.changed",
      equipmentId,
      alias: "state",
      value: on ? "ON" : "OFF",
      previous: null,
    });
  const order = (
    equipmentId: string,
    value: unknown,
    source: { kind: string; instanceId?: string; channel?: string },
  ) =>
    eventBus.emit({
      type: "equipment.order.executed",
      equipmentId,
      orderAlias: "power",
      value,
      source,
    } as EngineEvent);
  /** Advance in 10 s ticks, re-feeding the meter to keep it fresh. */
  const run = (signedW: number, seconds: number) => {
    for (let i = 0; i < Math.ceil(seconds / 10); i++) {
      vi.advanceTimersByTime(10_000);
      feedMeter(signedW);
    }
  };
  const claim = (
    instanceId: string,
    req: Partial<CapacityClaimRequest> & { equipmentId: string },
  ): CapacityClaimHandle =>
    arbiter.claim(instanceId, {
      onGranted: () => {},
      onRevoked: () => {},
      ...req,
    } as CapacityClaimRequest);
  const emitSettingsChanged = () =>
    eventBus.emit({ type: "settings.changed", keys: ["energy.arbiter.enabled"] });

  const revokedEvents = () =>
    events.filter((e) => e.type === "energy.capacity.revoked") as Array<
      Extract<EngineEvent, { type: "energy.capacity.revoked" }>
    >;
  const grantedEvents = () =>
    events.filter((e) => e.type === "energy.capacity.granted") as Array<
      Extract<EngineEvent, { type: "energy.capacity.granted" }>
    >;

  return {
    arbiter,
    eventBus,
    events,
    settingsMap,
    equipments,
    journalRows,
    logLines,
    learnedCalls,
    feedMeter,
    feedLoadPower,
    feedState,
    order,
    run,
    claim,
    emitSettingsChanged,
    revokedEvents,
    grantedEvents,
    setDaylight,
  };
}

describe("helpers", () => {
  it("trimmedMedian drops the extreme quarters", () => {
    expect(trimmedMedian([600])).toBe(600);
    expect(trimmedMedian([100, 600, 620, 640, 5000])).toBe(620);
    expect(trimmedMedian([600, 640])).toBe(640);
  });
});

describe("capacity arbiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("grants a single claim once the surplus holds through engageHoldS", () => {
    const h = makeHarness();
    const granted = vi.fn();
    h.claim("i1", { equipmentId: "pump", onGranted: granted });
    h.feedMeter(-1000); // exporting 1 kW
    h.run(-1000, 60);
    expect(granted).not.toHaveBeenCalled(); // engage hold not elapsed
    h.run(-1000, 80);
    expect(granted).toHaveBeenCalledOnce();
    expect(h.grantedEvents()).toHaveLength(1);
    const state = h.arbiter.getPublicState();
    expect(state.grants[0]?.equipmentId).toBe("pump");
    expect(state.journal.some((j) => j.kind === "granted")).toBe(true);
  });

  it("exposes the configured priority order for the roster table (#616)", () => {
    const h = makeHarness({ priority: ["heater", "pac", "pump"] });
    expect(h.arbiter.getPublicState().priority).toEqual(["heater", "pac", "pump"]);
  });

  it("keeps a claim pending when the surplus is below watts+margin", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" }); // needs 600+100
    h.feedMeter(-500);
    h.run(-500, 300);
    expect(h.grantedEvents()).toHaveLength(0);
    expect(h.arbiter.getPublicState().pending[0]?.reasonWaiting).toContain("insufficient-surplus");
  });

  it("publishes the surplus a pending claim waits for, not the load's own draw", () => {
    // The two differ by whatever grid the claim tolerates, and the UI quotes
    // this figure: a 600 W load willing to buy 400 W engages at 300 W, and
    // showing 600 there reads as "it will never start".
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump", toleratedImportW: 400 });
    h.feedMeter(-200);
    h.run(-200, 300);
    const [pending] = h.arbiter.getPublicState().pending;
    expect(pending?.watts).toBe(600);
    expect(pending?.needW).toBe(300); // 600 + 100 margin - 400 tolerated
  });

  it("resolves toleratedImportW from the equipment profile when the claim omits it (#550)", () => {
    const h = makeHarness({
      profiles: {
        pump: {
          class: "deferrable",
          nominalPowerW: 600,
          minOnS: 900,
          minOffS: 300,
          toleratedImportW: 400,
        },
      },
    });
    h.claim("i1", { equipmentId: "pump" }); // claim omits toleratedImportW
    // 300 W export is short of 700 (600 + 100) without tolerance, but the
    // profile's 400 W tolerance drops the need to 300 W → it engages.
    h.run(-300, 300);
    expect(h.grantedEvents()).toHaveLength(1);
    expect(h.arbiter.getPublicState().grants[0]?.equipmentId).toBe("pump");
  });

  it("a claim's explicit toleratedImportW overrides the equipment profile (#550)", () => {
    const h = makeHarness({
      profiles: {
        pump: {
          class: "deferrable",
          nominalPowerW: 600,
          minOnS: 900,
          minOffS: 300,
          toleratedImportW: 400,
        },
      },
    });
    h.claim("i1", { equipmentId: "pump", toleratedImportW: 0 }); // override: no tolerance
    // 500 W export WOULD engage the profile's 400 W tolerance (need 300), but the
    // claim overrides to 0 (need 700) so it stays pending — the override wins over
    // a would-engage profile (guards the `claim ?? profile` order, not `profile ?? claim`).
    h.run(-500, 300);
    expect(h.grantedEvents()).toHaveLength(0);
    const [pending] = h.arbiter.getPublicState().pending;
    expect(pending?.toleratedImportW).toBe(0);
    expect(pending?.needW).toBe(700); // 600 + 100 - 0, the profile's 400 is ignored
  });

  it("flags a pending claim as running when its load runs as a recipe must-run fallback (#491)", () => {
    // A recipe keeps a surplus claim but runs the load anyway (hot day). With
    // no surplus the claim stays pending, yet the load draws power — it must
    // read as running-without-surplus, not "waiting for surplus".
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.feedMeter(-500);
    h.run(-500, 300);
    // The claim is pending and idle so far.
    expect(h.arbiter.getPublicState().pending[0]?.running).toBe(false);

    // The recipe turns the load on outside a grant (must-run fallback).
    h.order("pump", "ON", { kind: "recipe", instanceId: "i1" });
    const [pending] = h.arbiter.getPublicState().pending;
    expect(pending?.equipmentId).toBe("pump");
    expect(pending?.running).toBe(true);

    // When the recipe switches it back off, it reads as waiting again.
    h.order("pump", "OFF", { kind: "recipe", instanceId: "i1" });
    expect(h.arbiter.getPublicState().pending[0]?.running).toBe(false);
  });

  it("does NOT revoke when its own grant collapses the export (reservation accounting)", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    expect(h.grantedEvents()).toHaveLength(1);
    // The pump physically starts: export drops to 400 W. Still exporting →
    // no deficit, whatever the hold. This is the anti-oscillation core.
    h.run(-400, 700);
    expect(h.revokedEvents()).toHaveLength(0);
    // #563 — the DISPLAYED figure is the true grid balance (exportW), so the
    // grant's own draw legitimately dents it: still exporting 400 W. The
    // no-revoke behaviour above is what reservation accounting protects.
    expect(h.arbiter.getPublicState().availableSurplusW).toBe(400);
  });

  it("shows a deficit while importing, not a phantom surplus equal to production (#563)", () => {
    // The bug: a home importing 1.2 kW while its managed loads soak up all of
    // the production read as "Actif +1.3 kW" (≈ production) because the pill
    // showed the reservation availableW (export + reserved), which stays
    // positive as long as the reclaimable reserved draw exceeds the import.
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150); // granted while exporting 1 kW
    expect(h.grantedEvents()).toHaveLength(1);
    // Clouds roll in: the granted pump keeps drawing ~600 W but the meter now
    // IMPORTS 400 W. The pump stays granted — its minOnS (900 s) anti-short-
    // cycle floor is far from elapsed — exactly the screenshot state.
    h.feedLoadPower("pump", 600);
    h.run(400, 30); // settle the EMA on the import
    const st = h.arbiter.getPublicState();
    expect(st.grants).toHaveLength(1); // still granted (minOn protects it)
    // Reservation availableW here would be export(-400) + reserved(600) = +200,
    // a phantom surplus. The fix reports the true grid balance: a 400 W deficit.
    expect(st.availableSurplusW).toBe(-400);
  });

  it("a background surge revokes bottom-up after releaseHoldS", () => {
    const h = makeHarness();
    h.claim("pacI", { equipmentId: "pac" });
    h.claim("pumpI", { equipmentId: "pump" });
    h.run(-3000, 150); // both granted
    expect(h.grantedEvents()).toHaveLength(2);
    // Hob: the house now IMPORTS 2.4 kW sustained (long enough to clear the
    // per-type minOnS windows as well as the release hold).
    h.run(2400, 1100);
    const revs = h.revokedEvents();
    expect(revs.length).toBeGreaterThanOrEqual(1);
    expect(revs[0].equipmentId).toBe("pump"); // bottom of ["pac","pump"]
    expect(revs[0].reason).toBe("surplus-deficit");
  });

  it("cloud pass shorter than releaseHoldS never revokes", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    h.run(300, 300); // import for 5 min < releaseHold 600 s
    h.run(-800, 100); // sun returns
    expect(h.revokedEvents()).toHaveLength(0);
  });

  it("minOnS blocks revocation until elapsed (no short-cycling)", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" }); // minOnS 900
    h.run(-1000, 150);
    expect(h.grantedEvents()).toHaveLength(1);
    h.run(2000, 700); // deficit sustained past releaseHold, but minOn not elapsed
    expect(h.revokedEvents()).toHaveLength(0);
    h.run(2000, 300); // now past minOn (grant age > 900 s)
    expect(h.revokedEvents()).toHaveLength(1);
  });

  it("minOffS blocks a re-grant after a revocation", () => {
    const h = makeHarness({
      profiles: { pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 300 } },
    });
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    h.run(2000, 700);
    expect(h.revokedEvents()).toHaveLength(1);
    h.run(-1000, 200); // engage hold satisfied but min-off (300 s) not yet
    expect(h.grantedEvents()).toHaveLength(1);
    h.run(-1000, 300);
    expect(h.grantedEvents()).toHaveLength(2);
  });

  it("with surplus for one, the higher-priority pending claim does not stop the lower one", () => {
    const h = makeHarness();
    h.claim("pacI", { equipmentId: "pac" }); // needs 2100
    h.claim("pumpI", { equipmentId: "pump" }); // needs 700
    h.run(-800, 200);
    expect(h.grantedEvents()).toHaveLength(1);
    expect(h.grantedEvents()[0].equipmentId).toBe("pump");
  });

  it("a higher-priority claim preempts lower grants when the shortfall is coverable", () => {
    const h = makeHarness({
      profiles: {
        pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
      },
    });
    h.claim("pumpI", { equipmentId: "pump" });
    h.run(-800, 150); // pump granted
    expect(h.grantedEvents()[0].equipmentId).toBe("pump");
    h.claim("pacI", { equipmentId: "pac" }); // outranks pump, needs 2100
    h.run(-1600, 130); // headroom 1600 < 2100, shortfall 500 ≤ pump 600, for the engage hold
    const revs = h.revokedEvents();
    expect(revs).toHaveLength(1);
    expect(revs[0].equipmentId).toBe("pump");
    expect(revs[0].reason).toBe("priority-preempted");
    // Pump physically stops → export recovers → pac granted.
    h.run(-2200, 150);
    expect(h.grantedEvents().map((e) => e.equipmentId)).toContain("pac");
  });

  it("manual order on a granted equipment revokes immediately and suspends", () => {
    const h = makeHarness();
    const revoked = vi.fn();
    h.claim("i1", { equipmentId: "pump", onRevoked: revoked });
    h.run(-1000, 150);
    h.order("pump", false, { kind: "manual", instanceId: undefined });
    expect(revoked).toHaveBeenCalledWith("manual-override");
    const denied = h.claim("i2", { equipmentId: "pump" });
    expect(denied.status()).toBe("denied");
    expect(denied.deniedReason).toBe("override-active");
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("pump");
  });

  it("does not list a suspended load in BOTH pending and suspensions", () => {
    // A claim that was still pending (insufficient surplus) when a wall-switch-on
    // override fires lingers as pending — `suspend()` only revokes GRANTED
    // claims. The read model must surface the load once ("Suspendu"), not also
    // as "En attente (override-active)". Regression: prod showed "Pompe Piscine"
    // twice at once.
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" }); // needs 600+100
    h.feedMeter(-200); // below engage threshold → stays pending
    h.run(-200, 300);
    expect(h.arbiter.getPublicState().pending[0]?.equipmentId).toBe("pump");
    // User turns the pump on at the wall while it is still pending.
    h.order("pump", true, { kind: "manual", instanceId: undefined });
    const state = h.arbiter.getPublicState();
    expect(state.suspensions.map((s) => s.equipmentId)).toEqual(["pump"]);
    expect(state.pending.map((p) => p.equipmentId)).not.toContain("pump");
  });

  it("a recipe order on a granted equipment does NOT suspend", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    h.order("pump", true, { kind: "recipe", instanceId: "i1" });
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
    expect(h.revokedEvents()).toHaveLength(0);
  });

  // #420 — after a device reconnect the confirmation tracker re-dispatches
  // Sowel's OWN last unconfirmed order (typically a recipe order) as
  // { kind: "external", channel: "delivery-retry" }. That is not a human
  // action: it must neither suspend arbitration nor revoke a live grant.
  it("an external delivery-retry re-dispatch does NOT suspend a granted load", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150); // pump granted
    h.order("pump", true, { kind: "external", channel: RETRY_CHANNEL });
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
    expect(h.revokedEvents()).toHaveLength(0);
  });

  it("a non-retry external order still suspends (genuine external control)", () => {
    const h = makeHarness();
    h.order("pump", true, { kind: "external", channel: "home-assistant" });
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("pump");
  });

  it("resume lifts a suspension immediately", () => {
    const h = makeHarness();
    const first = h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    h.order("pump", false, { kind: "manual" });
    expect(h.arbiter.resumeEquipment("pump")).toBe(true);
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
    expect(h.arbiter.resumeEquipment("pump")).toBe(false); // nothing to lift
    first.release(); // the revoked claim still owns the equipment (FR-4)
    const again = h.claim("i2", { equipmentId: "pump" });
    expect(again.status()).toBe("pending");
  });

  it("listens to the live power of a meter that also publishes a half-hour average (#1621)", () => {
    const h = makeHarness({
      bindings: {
        grid: [
          { alias: "demand_30min", category: "power" },
          { alias: "power", category: "power" },
        ],
      },
    });
    h.run(-1000, 60); // on `power`
    expect(h.arbiter.getPublicState().state).toBe("active");
  });

  it("meter silence revokes everything and degrades; fresh data re-arms", () => {
    const h = makeHarness();
    const revoked = vi.fn();
    h.claim("i1", { equipmentId: "pump", onRevoked: revoked });
    h.run(-1000, 150);
    expect(h.grantedEvents()).toHaveLength(1);
    vi.advanceTimersByTime(400_000); // > staleAfterS with no meter data
    expect(revoked).toHaveBeenCalledWith("meter-stale");
    expect(h.arbiter.getPublicState().state).toBe("degraded");
    expect(h.arbiter.getPublicState().availableSurplusW).toBeNull();
    // Fresh data → active again, and the still-pending claim can be served.
    h.run(-1000, 500); // min-off (300 s) then engage hold
    expect(h.arbiter.getPublicState().state).toBe("active");
    expect(h.grantedEvents()).toHaveLength(2);
  });

  it("disabling via settings revokes all with reason disabled", () => {
    const h = makeHarness();
    const revoked = vi.fn();
    h.claim("i1", { equipmentId: "pump", onRevoked: revoked });
    h.run(-1000, 150);
    h.settingsMap.set("energy.arbiter.enabled", "false");
    h.emitSettingsChanged();
    expect(revoked).toHaveBeenCalledWith("disabled");
    const denied = h.claim("i2", { equipmentId: "pump" });
    expect(denied.deniedReason).toBe("arbiter-disabled");
  });

  it("denies claims on non-profiled equipments and double claims", () => {
    const h = makeHarness();
    expect(h.claim("i1", { equipmentId: "lamp" }).deniedReason).toBe("not-profiled");
    const first = h.claim("i1", { equipmentId: "pump" });
    expect(first.status()).toBe("pending");
    expect(h.claim("i2", { equipmentId: "pump" }).deniedReason).toBe("equipment-already-claimed");
    first.release();
    expect(h.claim("i2", { equipmentId: "pump" }).status()).toBe("pending");
  });

  it("claim watts default to the profile nominal", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pac" }); // nominal 2000 → need 2100
    h.run(-1500, 300);
    expect(h.grantedEvents()).toHaveLength(0);
    h.run(-2200, 150);
    expect(h.grantedEvents()).toHaveLength(1);
  });

  it("revokes with reason disabled when the equipment is removed mid-grant", () => {
    const h = makeHarness();
    const revoked = vi.fn();
    h.claim("i1", { equipmentId: "pump", onRevoked: revoked });
    h.run(-1000, 150);
    h.equipments.delete("pump");
    h.eventBus.emit({
      type: "equipment.removed",
      equipmentId: "pump",
      equipmentName: "Pompe Piscine",
      zoneId: "z",
    });
    expect(revoked).toHaveBeenCalledWith("disabled");
  });

  it("a throwing recipe callback never breaks the arbiter", () => {
    const h = makeHarness();
    h.claim("i1", {
      equipmentId: "pump",
      onGranted: () => {
        throw new Error("recipe bug");
      },
    });
    h.run(-1000, 150);
    expect(h.grantedEvents()).toHaveLength(1);
    // Arbiter still functional afterwards:
    h.claim("i2", { equipmentId: "heater", toleratedImportW: 0 });
    h.run(-3000, 150);
    expect(h.grantedEvents()).toHaveLength(2);
  });

  it("journal is bounded", () => {
    const h = makeHarness();
    for (let i = 0; i < 230; i++) h.claim("i", { equipmentId: "lamp" }); // each denial journals
    expect(h.arbiter.getPublicState().journal.length).toBeLessThanOrEqual(200);
  });

  // ── Effective watts (FR-2, three tiers) ───────────────────

  it("a modulating load frees headroom as its live draw falls", () => {
    const h = makeHarness();
    h.claim("pacI", { equipmentId: "pac" });
    h.run(-2200, 150);
    expect(h.grantedEvents()[0].equipmentId).toBe("pac");
    // PAC ramps down to 1.2 kW → export rises accordingly. #563 — the
    // displayed figure is the true grid balance (exportW): now exporting 1 kW.
    h.feedLoadPower("pac", 1200);
    h.run(-1000, 50);
    expect(h.arbiter.getPublicState().availableSurplusW).toBe(1000);
    // The freed headroom serves the pump without any release.
    h.claim("pumpI", { equipmentId: "pump" });
    h.run(-1000, 150);
    expect(h.grantedEvents().map((e) => e.equipmentId)).toContain("pump");
  });

  it("a silent clamp mid-grant falls back to learned/declared without a revocation", () => {
    const h = makeHarness();
    h.claim("pacI", { equipmentId: "pac" });
    h.run(-2200, 150);
    h.feedLoadPower("pac", 1800);
    // Clamp goes silent for > 120 s: tier 1 stale → falls back, no revoke.
    h.run(-300, 200);
    expect(h.revokedEvents()).toHaveLength(0);
  });

  it("watts-divergence is journaled once when measurement disagrees with the declared nominal", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" }); // nominal 600
    h.run(-1000, 150);
    h.feedLoadPower("pump", 900); // > 30 % off
    h.run(-400, 50);
    const entries = h.arbiter.getPublicState().journal.filter((j) => j.kind === "watts-divergence");
    expect(entries).toHaveLength(1);
    expect(entries[0].watts).toBe(900);
  });

  // ── Already-running claims & unclaimed runs (rule 5) ──────

  it("grants an already-running load through its own draw (review decision 11)", () => {
    const h = makeHarness({
      profiles: { pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 } },
    });
    // Recipe force-runs the pump (must-run): 600 W drawn, export only 200 W.
    h.order("pump", true, { kind: "recipe", instanceId: "i1" });
    h.feedLoadPower("pump", 600);
    h.claim("i1", { equipmentId: "pump" });
    // headroom 200 + ownDraw 600 = 800 ≥ need 700 → grantable. The clamp
    // keeps reporting (freshness window is 120 s), like a real clamp would.
    for (let i = 0; i < 15; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-200);
      h.feedLoadPower("pump", 600);
    }
    expect(h.grantedEvents()).toHaveLength(1);
    // #563 — displayed figure is the true grid balance (exportW): 200 W export.
    // The own-draw reservation (used internally so the grant holds) is not
    // added to the user-facing surplus any more.
    expect(h.arbiter.getPublicState().availableSurplusW).toBe(200);
  });

  it("journals unclaimed-run once for a grantless recipe run", () => {
    const h = makeHarness();
    h.feedMeter(-100);
    h.order("pump", true, { kind: "recipe", instanceId: "i1" });
    h.order("pump", true, { kind: "recipe", instanceId: "i1" }); // repeat: no dup
    const entries = h.arbiter.getPublicState().journal.filter((j) => j.kind === "unclaimed-run");
    expect(entries).toHaveLength(1);
  });

  it("closes an unclaimed run when the load stops, so it reads as a span", () => {
    // Without the end the timeline can only show where the run started, which
    // says nothing about how long the load held power outside arbitration.
    const h = makeHarness();
    h.feedMeter(-100);
    h.order("pump", true, { kind: "recipe", instanceId: "i1" });
    h.order("pump", false, { kind: "recipe", instanceId: "i1" });
    const kinds = h.arbiter
      .getPublicState()
      .journal.filter((j) => j.kind.startsWith("unclaimed-run"))
      .map((j) => j.kind);
    expect(kinds).toEqual(["unclaimed-run-ended", "unclaimed-run"]); // newest-first
  });

  it("does not close a run that was never flagged as unclaimed", () => {
    const h = makeHarness({ priority: ["pump"] });
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150); // granted, so the run is arbitrated
    h.order("pump", false, { kind: "recipe", instanceId: "i1" });
    const kinds = h.arbiter.getPublicState().journal.map((j) => j.kind);
    expect(kinds).not.toContain("unclaimed-run-ended");
  });

  // ── Issue #535 — OFF loads must not stay "on outside arbitration" ──

  it("a manual OFF order closes an unclaimed run and journals suspended with running=false", () => {
    const h = makeHarness();
    h.feedMeter(-100);
    h.order("pump", true, { kind: "recipe", instanceId: "i1" }); // unclaimed run starts
    h.order("pump", false, { kind: "manual" }); // human switches it off
    const journal = h.arbiter.getPublicState().journal;
    // The run is closed even though the OFF came from a manual order, and the
    // suspension records that the load is stopped — both feed the timeline.
    expect(journal.map((j) => j.kind)).toContain("unclaimed-run-ended");
    expect(journal.find((j) => j.kind === "suspended")?.running).toBe(false);
  });

  it("a manual ON order journals suspended with running=true", () => {
    const h = makeHarness();
    h.order("pump", true, { kind: "manual" });
    expect(h.arbiter.getPublicState().journal.find((j) => j.kind === "suspended")?.running).toBe(
      true,
    );
  });

  it("a reported OFF state closes an unclaimed run (load stopping on its own)", () => {
    const h = makeHarness();
    h.feedMeter(-100);
    h.order("pump", true, { kind: "recipe", instanceId: "i1" });
    h.feedState("pump", false); // the load's own regulation stopped it — no order
    expect(h.arbiter.getPublicState().journal.map((j) => j.kind)).toContain("unclaimed-run-ended");
  });

  it("a wall-switch-off suspension journals running=false", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    h.order("pump", true, { kind: "recipe", instanceId: "i1" });
    h.feedState("pump", false); // flipped off at the box
    h.run(-400, 80); // > divergenceConfirmS
    const suspended = h.arbiter.getPublicState().journal.find((j) => j.kind === "suspended");
    expect(suspended?.reason).toBe("wall-switch-off");
    expect(suspended?.running).toBe(false);
  });

  it("an EV charger reading off after a recipe start is the car, not a wall switch", () => {
    const h = makeHarness();
    // The pump stands in for a charger: its `state` follows the car's draw.
    (h.equipments.get("pump") as { type: string }).type = "ev_charger";
    const handle = h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    expect(handle.status()).toBe("granted");
    h.order("pump", true, { kind: "recipe", instanceId: "i1" });
    h.feedState("pump", false); // the car sleeps: the charger keeps reading off
    h.run(-400, 300); // well past divergenceConfirmS
    expect(h.arbiter.getPublicState().journal.some((j) => j.kind === "suspended")).toBe(false);
    expect(handle.status()).toBe("granted");
    // A person's order still suspends it.
    h.order("pump", false, { kind: "manual" });
    expect(h.arbiter.getPublicState().journal.some((j) => j.kind === "suspended")).toBe(true);
  });

  it("suspension TTL expiry journals a resumed hand-back with the load state", () => {
    const h = makeHarness({ settings: { "energy.arbiter.overrideTtlS": "60" } });
    h.feedState("pump", false);
    h.order("pump", false, { kind: "manual" }); // suspends for 60 s
    h.run(-100, 80); // ticks past the TTL
    const resumed = h.arbiter.getPublicState().journal.find((j) => j.kind === "resumed");
    // A silent lapse left the timeline painting the pre-expiry state forever.
    expect(resumed?.reason).toBe("override-expired");
    expect(resumed?.running).toBe(false);
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
  });

  it("an explicit resume journals the observed load state", () => {
    const h = makeHarness();
    h.feedState("pump", true);
    h.order("pump", true, { kind: "manual" });
    h.arbiter.resumeEquipment("pump");
    const resumed = h.arbiter.getPublicState().journal.find((j) => j.kind === "resumed");
    expect(resumed?.reason).toBe("resume control");
    expect(resumed?.running).toBe(true);
  });

  it("a comfort load (PAC) reported OFF closes its unclaimed run — the prod #535 scenario", () => {
    // Smart Cooling starts the PAC as a raw-export fallback (no grant), the
    // PAC reaches temperature and stops itself: a state report, never an
    // order. The state observation must not be gated on the deferrable class.
    const h = makeHarness();
    h.feedMeter(-100);
    h.order("pac", true, { kind: "recipe", instanceId: "i1" }); // unclaimed run
    h.feedState("pac", false);
    expect(h.arbiter.getPublicState().journal.map((j) => j.kind)).toContain("unclaimed-run-ended");
  });

  it("a comfort load's reported state never triggers a wall-switch suspension (FR-6 stays deferrable-only)", () => {
    const h = makeHarness();
    h.feedMeter(-100);
    h.feedState("pac", true); // on by itself, no grant, no recipe order
    h.run(-100, 80); // > divergenceConfirmS
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
  });

  it("a boolean-valued 'power' alias is the state binding when no 'state' alias exists (prod PAC shape)", () => {
    // The Panasonic PAC exposes its on/off switch as alias "power" (category
    // "power", boolean value) with no "state" alias at all — a wattmeter
    // would read numeric there, so the boolean value disambiguates.
    const h = makeHarness({
      bindings: {
        pac: [
          { alias: "power", category: "power", value: true },
          { alias: "nanoe", category: "generic", value: "on" },
        ],
      },
    });
    h.feedMeter(-100);
    h.order("pac", true, { kind: "recipe", instanceId: "i1" }); // unclaimed run
    h.eventBus.emit({
      type: "equipment.data.changed",
      equipmentId: "pac",
      alias: "power",
      value: false, // the PAC reached temperature and reports its switch off
      previous: null,
    });
    expect(h.arbiter.getPublicState().journal.map((j) => j.kind)).toContain("unclaimed-run-ended");
  });

  // Specs 264 and 271: two readings that could say the load runs. Whose is the load's?
  it.each<[string, EquipmentType, { alias: string; category: string; value: unknown }[], string]>([
    [
      "a pool heat pump: its mode, not the filtration relay",
      "pool_heat_pump",
      [
        { alias: "mode", category: "operation_mode", value: "ON" },
        { alias: "filtration_state", category: "on_off_state", value: true },
      ],
      "mode",
    ],
    [
      "a charger: its own state, not the relay bound before it",
      "ev_charger",
      [
        { alias: "relay", category: "on_off_state", value: true },
        { alias: "state", category: "on_off_state", value: true },
      ],
      "state",
    ],
    [
      "a thermostat: its on/off, not its mode nor the watts of its clamp",
      "thermostat",
      [
        { alias: "mode", category: "operation_mode", value: "ON" },
        { alias: "power", category: "power", value: 900 },
        { alias: "state", category: "on_off_state", value: true },
      ],
      "state",
    ],
  ])("reads the run state of %s", (_, type, bindings, own) => {
    for (const alias of bindings.map((b) => b.alias)) {
      const h = makeHarness({ bindings: { pac: bindings } });
      h.equipments.get("pac")!.type = type;
      h.feedMeter(-100);
      h.order("pac", true, { kind: "recipe", instanceId: "i1" });
      h.eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: "pac",
        alias,
        value: false,
        previous: null,
      });
      const ended = h.arbiter
        .getPublicState()
        .journal.some((j) => j.kind === "unclaimed-run-ended");
      expect(ended, alias).toBe(alias === own);
    }
  });

  it("a boolean value on a non-state alias is not read as the run state", () => {
    // A load can expose other boolean aliases (window detection, child lock…);
    // only the state binding may close a run or feed the running flag.
    const h = makeHarness();
    h.feedMeter(-100);
    h.order("pac", true, { kind: "recipe", instanceId: "i1" }); // unclaimed run
    h.eventBus.emit({
      type: "equipment.data.changed",
      equipmentId: "pac",
      alias: "window_detection",
      value: "OFF",
      previous: null,
    });
    expect(h.arbiter.getPublicState().journal.map((j) => j.kind)).not.toContain(
      "unclaimed-run-ended",
    );
  });

  // ── Tolerated import & slack (FR-3) ───────────────────────

  it("toleratedImportW widens engage and narrows release by exactly that amount", () => {
    const h = makeHarness({ priority: ["heater"] });
    h.claim("i1", { equipmentId: "heater", toleratedImportW: 200 });
    // need = 2200 + 100 − 200 = 2100
    h.run(-2000, 300);
    expect(h.grantedEvents()).toHaveLength(0);
    h.run(-2150, 150);
    expect(h.grantedEvents()).toHaveLength(1);
    // Import within the tolerance is NOT a deficit…
    h.run(150, 700);
    expect(h.revokedEvents()).toHaveLength(0);
    // …beyond it, it is.
    h.run(400, 700);
    expect(h.revokedEvents()).toHaveLength(1);
  });

  it("slack high yields the surplus to a lower-priority none claim", () => {
    const h = makeHarness({
      priority: ["pump", "heater"],
      profiles: {
        pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
        heater: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
      },
    });
    h.claim("pumpI", { equipmentId: "pump", slack: "high" }); // top of list, steps down
    h.claim("heaterI", { equipmentId: "heater", slack: "none" });
    h.run(-800, 200); // fits exactly one 600 W load
    expect(h.grantedEvents()).toHaveLength(1);
    expect(h.grantedEvents()[0].equipmentId).toBe("heater");
  });

  // ── Signed accounting regression (review decision 10) ─────

  it("an import under active grants produces a positive deficit and a revocation", () => {
    const h = makeHarness({
      profiles: { pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 } },
    });
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    expect(h.grantedEvents()).toHaveLength(1);
    // House pulls 300 W off the grid, sustained. With the clamped-export
    // draft this deficit computed to zero and nothing ever revoked.
    h.run(300, 700);
    expect(h.revokedEvents()).toHaveLength(1);
    expect(h.revokedEvents()[0].reason).toBe("surplus-deficit");
  });

  // ── Unhonored revokes (review decision 12) ────────────────

  it("an unhonored revoke marks the load unresponsive and revokes nobody else", () => {
    const h = makeHarness({
      priority: ["pac", "pump"],
      profiles: {
        pac: { class: "comfort", nominalPowerW: 2000, minOnS: 0, minOffS: 0 },
        pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
      },
    });
    h.claim("pacI", { equipmentId: "pac" });
    h.claim("pumpI", { equipmentId: "pump" });
    h.run(-3000, 150);
    expect(h.grantedEvents()).toHaveLength(2);
    h.feedLoadPower("pump", 600);
    // Deficit of ~400 W: bottom-up revokes the pump only.
    h.run(400, 700);
    expect(h.revokedEvents()).toHaveLength(1);
    expect(h.revokedEvents()[0].equipmentId).toBe("pump");
    // The pump recipe never acts: draw stays, export never recovers. Keep
    // feeding its clamp so the excused-draw accounting sees fresh data.
    for (let i = 0; i < 130; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(400);
      h.feedLoadPower("pump", 600);
    }
    const journal = h.arbiter.getPublicState().journal;
    expect(journal.some((j) => j.kind === "revoke-not-honored")).toBe(true);
    // The cascade is contained: the PAC keeps its grant.
    expect(h.revokedEvents().filter((e) => e.equipmentId === "pac")).toHaveLength(0);
  });

  it("releaseDelayS suppresses revoke-not-honored within the declared shutdown window, anti-cascade intact (#631)", () => {
    const h = makeHarness({
      priority: ["pac", "heater"],
      profiles: {
        pac: { class: "comfort", nominalPowerW: 2000, minOnS: 0, minOffS: 0 },
        heater: {
          class: "deferrable",
          nominalPowerW: 600,
          minOnS: 0,
          minOffS: 0,
          releaseDelayS: 1800, // ~30 min appliance tail, > the 600 s global hold
        },
      },
    });
    h.claim("pacI", { equipmentId: "pac" });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-3000, 150);
    expect(h.grantedEvents()).toHaveLength(2);
    h.feedLoadPower("heater", 600);
    // Deficit ~400 W: bottom-up revokes the heater only.
    h.run(400, 700);
    expect(h.revokedEvents().map((e) => e.equipmentId)).toContain("heater");

    // Heater keeps drawing its tail. Advance ~15 min: past the global hold
    // (600 s) but inside the declared inertia (1800 s).
    for (let i = 0; i < 90; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(400);
      h.feedLoadPower("heater", 600);
    }
    let journal = h.arbiter.getPublicState().journal;
    // Not flagged yet — the tail is expected, not overdue.
    expect(journal.some((j) => j.kind === "revoke-not-honored" && j.equipmentId === "heater")).toBe(
      false,
    );
    // Anti-cascade still holds: the heater is excused as background at the
    // global hold, so the PAC keeps its grant despite the sustained deficit.
    expect(h.revokedEvents().filter((e) => e.equipmentId === "pac")).toHaveLength(0);

    // Advance past the declared window (~35 min total of unhonored draw): now
    // genuinely overdue → flagged.
    for (let i = 0; i < 130; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(400);
      h.feedLoadPower("heater", 600);
    }
    journal = h.arbiter.getPublicState().journal;
    expect(journal.some((j) => j.kind === "revoke-not-honored" && j.equipmentId === "heater")).toBe(
      true,
    );
  });

  // ── Unhonored revokes: no accusation without a measured draw (#732) ──

  it("a load that was drawing nothing is never accused of ignoring the revoke (#732)", () => {
    const h = makeHarness({
      priority: ["pump", "heater"],
      profiles: {
        pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
        heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 },
      },
    });
    h.claim("pumpI", { equipmentId: "pump" });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-3000, 150);
    expect(h.grantedEvents()).toHaveLength(2);
    // The heater has its grant and its order, but draws nothing — breaker left
    // off while the household is away (the prod case). The pump is the only
    // real consumer.
    h.feedLoadPower("pump", 600);
    h.feedLoadPower("heater", 0);
    // Evening: production collapses into a sustained, DEEPENING import. The
    // bottom of the list (heater) is revoked first.
    h.run(400, 700);
    expect(h.revokedEvents().map((e) => e.equipmentId)).toContain("heater");

    // Export never "recovers" — the sun is setting, not the heater refusing.
    for (let i = 0; i < 130; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(600);
      h.feedLoadPower("pump", 600);
      h.feedLoadPower("heater", 0);
    }
    const journal = h.arbiter.getPublicState().journal;
    expect(journal.some((j) => j.kind === "revoke-not-honored" && j.equipmentId === "heater")).toBe(
      false,
    );
    // And the deficit keeps being worked: the heater is not excused as
    // background draw, so the pass moves on to the load that is actually
    // consuming instead of stopping at a phantom.
    expect(h.revokedEvents().map((e) => e.equipmentId)).toContain("pump");
  });

  it("an unmetered load that reports itself OFF is not accused either (#732)", () => {
    const h = makeHarness({
      priority: ["pump", "heater"],
      profiles: {
        pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
        heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 },
      },
      // No power binding on the heater: its reported state is all the arbiter
      // gets, so that state must be enough to clear the watchdog.
      bindings: { heater: [{ alias: "state", category: "generic" }] },
    });
    h.claim("pumpI", { equipmentId: "pump" });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-3000, 150);
    expect(h.grantedEvents()).toHaveLength(2);
    h.feedLoadPower("pump", 600);
    h.feedState("heater", true);
    h.run(400, 700);
    expect(h.revokedEvents().map((e) => e.equipmentId)).toContain("heater");
    // The recipe honors the revoke: the relay opens and says so.
    h.feedState("heater", false);
    for (let i = 0; i < 130; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(600);
      h.feedLoadPower("pump", 600);
    }
    const journal = h.arbiter.getPublicState().journal;
    expect(journal.some((j) => j.kind === "revoke-not-honored" && j.equipmentId === "heater")).toBe(
      false,
    );
  });

  it("a load that stops late drops its background excuse and can be granted again (#732)", () => {
    const h = makeHarness({
      priority: ["pac", "heater"],
      profiles: {
        pac: { class: "comfort", nominalPowerW: 2000, minOnS: 0, minOffS: 0 },
        heater: {
          class: "deferrable",
          nominalPowerW: 2200,
          minOnS: 0,
          minOffS: 0,
          releaseDelayS: 1800, // declared shutdown inertia, > the 600 s hold
        },
      },
    });
    h.claim("pacI", { equipmentId: "pac" });
    const heaterClaim = h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    expect(h.grantedEvents()).toHaveLength(2);
    h.feedLoadPower("heater", 2200);
    h.run(400, 700);
    expect(h.revokedEvents().map((e) => e.equipmentId)).toContain("heater");
    // Past the global hold with the draw still there: excused as background.
    for (let i = 0; i < 70; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(400);
      h.feedLoadPower("heater", 2200);
    }
    // It does stop — late, but it stops. Export does not recover (a cloud, or
    // the evening), so only the load's own measurement tells the truth.
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(400);
      h.feedLoadPower("heater", 0);
    }
    const journal = h.arbiter.getPublicState().journal;
    expect(journal.some((j) => j.kind === "revoke-not-honored" && j.equipmentId === "heater")).toBe(
      false,
    );
    // The excuse is lifted with the watchdog: surplus returns and the heater
    // is grantable again, instead of sitting out the 2 x grace window.
    expect(heaterClaim.status()).toBe("pending");
    h.run(-5000, 150);
    h.feedLoadPower("heater", 0);
    h.run(-5000, 150);
    expect(heaterClaim.status()).toBe("granted");
  });

  it("an inertial load's own OFF report does not hand back the anti-cascade excuse (#733)", () => {
    const h = makeHarness({
      priority: ["pac", "heater"],
      profiles: {
        pac: { class: "comfort", nominalPowerW: 2000, minOnS: 0, minOffS: 0 },
        heater: {
          class: "deferrable",
          nominalPowerW: 2200,
          minOnS: 0,
          minOffS: 0,
          releaseDelayS: 1800, // the Calypso case: contact opens, pump runs on
        },
      },
      // No power binding: the relay's state report is all the arbiter gets,
      // and on this load it says nothing about the current still flowing.
      bindings: { heater: [{ alias: "state", category: "generic" }] },
    });
    h.claim("pacI", { equipmentId: "pac" });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    expect(h.grantedEvents()).toHaveLength(2);
    h.feedState("heater", true);
    h.run(400, 700);
    expect(h.revokedEvents().map((e) => e.equipmentId)).toContain("heater");
    // The contact opens immediately — the tail does not.
    h.feedState("heater", false);
    for (let i = 0; i < 130; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(400);
    }
    // The excuse must hold: the PAC keeps its grant instead of paying for a
    // shutdown that has not electrically happened yet.
    expect(h.revokedEvents().filter((e) => e.equipmentId === "pac")).toHaveLength(0);
  });

  it("a large load still importing hundreds of watts does not count as idle (#733)", () => {
    const h = makeHarness({
      priority: ["pac", "heater"],
      profiles: {
        pac: { class: "comfort", nominalPowerW: 2000, minOnS: 0, minOffS: 0 },
        heater: { class: "deferrable", nominalPowerW: 5000, minOnS: 0, minOffS: 0 },
      },
    });
    h.claim("pacI", { equipmentId: "pac" });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-8000, 150);
    expect(h.grantedEvents()).toHaveLength(2);
    h.feedLoadPower("heater", 5000);
    h.run(400, 700);
    expect(h.revokedEvents().map((e) => e.equipmentId)).toContain("heater");
    // It winds down to 400 W and stays there — 8 % of nominal, but 400 W of
    // real import. An idle threshold scaled to nominal would call this idle.
    for (let i = 0; i < 130; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(400);
      h.feedLoadPower("heater", 400);
    }
    expect(h.revokedEvents().filter((e) => e.equipmentId === "pac")).toHaveLength(0);
  });

  // ── Draw observation on a granted load (spec 164) ─────────

  /** Journal entries of the two spec-164 kinds, oldest first. */
  const drawEntries = (h: ReturnType<typeof makeHarness>) =>
    [...h.arbiter.getPublicState().journal]
      .reverse()
      .filter((j) => j.kind === "draw-stopped" || j.kind === "draw-started");

  it("journals draw-stopped once a granted load has measured idle for 5 min", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    expect(h.grantedEvents()).toHaveLength(1);
    // Consuming for a while: nothing to say, the ribbon already shows that.
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    expect(drawEntries(h)).toHaveLength(0);
    // Its thermostat opens. The flip needs the full confirmation window.
    for (let i = 0; i < 25; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 0);
    }
    expect(drawEntries(h)).toHaveLength(0); // ~4 min in, not yet
    // The per-load EMA (tau 30 s) takes ~100 s to fall under the idle
    // threshold, and the confirmation window runs from there.
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 0);
    }
    const entries = drawEntries(h);
    expect(entries).toHaveLength(1);
    expect(entries[0].kind).toBe("draw-stopped");
    expect(entries[0].equipmentId).toBe("heater");
  });

  it("journals draw-started once, when the load consumes again", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 0);
    }
    expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped"]);
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped", "draw-started"]);
  });

  it("says a load consumes again about a minute after it restarts (#1517)", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    const stateOf = () =>
      h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state;
    const feed = (watts: number, ticks: number) => {
      for (let i = 0; i < ticks; i++) {
        vi.advanceTimersByTime(10_000);
        h.feedMeter(-5000);
        h.feedLoadPower("heater", watts);
      }
    };
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    feed(0, 60);
    expect(stateOf()).toBe("granted-idle");
    feed(2200, 6); // one minute: still inside the window
    expect(stateOf()).toBe("granted-idle");
    feed(2200, 4); // 100 s in all, far short of the five minutes a stop needs
    expect(stateOf()).toBe("granted");
    expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped", "draw-started"]);
  });

  it("does not take one reading from a once-a-minute meter for a restart (#1517)", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    const minute = (watts: number) => {
      h.feedLoadPower("heater", watts);
      h.run(-5000, 60);
    };
    for (let i = 0; i < 10; i++) minute(0);
    expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped"]);
    // A blip, gone at the next report. The strong ones leave the smoothed draw
    // above the idle threshold for longer than the delay.
    for (const blip of [500, 2200, 7400]) {
      minute(blip);
      for (let i = 0; i < 5; i++) minute(0);
      expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped"]);
    }
    minute(2200);
    minute(2200);
    expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped", "draw-started"]);
  });

  it("does not take a spike from an on-change meter for a restart (#1517)", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    for (let i = 0; i < 10; i++) {
      h.feedLoadPower("heater", 0);
      h.run(-5000, 60);
    }
    h.feedLoadPower("heater", 2200);
    vi.advanceTimersByTime(2_000);
    h.feedLoadPower("heater", 0); // then silence: nothing left to report
    h.run(-5000, 600);
    expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped"]);
    // One reading and silence is no confirmation either.
    h.feedLoadPower("heater", 2200);
    h.run(-5000, 600);
    expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped"]);
  });

  it("a load cycling faster than the stop delay journals nothing (#1517)", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    for (let cycle = 0; cycle < 6; cycle++) {
      for (const watts of [2200, 0]) {
        for (let i = 0; i < 18; i++) {
          vi.advanceTimersByTime(10_000);
          h.feedMeter(-5000);
          h.feedLoadPower("heater", watts);
        }
      }
    }
    expect(drawEntries(h)).toHaveLength(0);
  });

  it("says nothing about a dip shorter than the confirmation window", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    for (let i = 0; i < 12; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 0); // 2 min
    }
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    expect(drawEntries(h)).toHaveLength(0);
  });

  it("never speaks for a load it cannot measure", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
      bindings: { heater: [{ alias: "state", category: "generic" }] },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    expect(h.grantedEvents()).toHaveLength(1);
    h.feedState("heater", false); // even reporting itself off
    h.run(-5000, 1200);
    expect(drawEntries(h)).toHaveLength(0);
  });

  it("holds the state when the measurement goes stale mid-window", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    // Three minutes of measured idle, then the load's meter goes silent. The
    // window must not mature on stale data: LIVE_DRAW_FRESH_MS (120 s) passes,
    // then a long silence.
    for (let i = 0; i < 18; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 0);
    }
    h.run(-5000, 1200);
    expect(drawEntries(h)).toHaveLength(0);
  });

  it("a load that never starts flips exactly once, one window after the grant", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    for (let i = 0; i < 200; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 0);
    }
    expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped"]);
  });

  it("a revoke ends the observation: the next grant starts from the green again", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 0);
    }
    expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped"]);
    // Deficit revokes it, then surplus returns and it is granted again, this
    // time drawing. No `draw-started` should be invented for the new grant.
    h.run(400, 700);
    expect(h.revokedEvents().map((e) => e.equipmentId)).toContain("heater");
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    expect(h.grantedEvents().length).toBeGreaterThan(1);
    expect(drawEntries(h).map((j) => j.kind)).toEqual(["draw-stopped"]);
  });

  // ── Wall-switch divergence (FR-6, review decision 16) ─────

  it("a granted load reported OFF at the wall is revoked and suspended", () => {
    const h = makeHarness();
    const revoked = vi.fn();
    h.claim("i1", { equipmentId: "pump", onRevoked: revoked });
    h.run(-1000, 150);
    h.order("pump", true, { kind: "recipe", instanceId: "i1" }); // recipe turned it on
    h.feedState("pump", false); // somebody flips the selector on the box
    h.run(-400, 80); // > divergenceConfirmS
    expect(revoked).toHaveBeenCalledWith("manual-override");
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("pump");
  });

  it("a load forced ON at the wall outside arbitration is suspended", () => {
    const h = makeHarness();
    h.feedMeter(-100);
    h.feedState("pump", true); // no grant, no recipe order
    h.run(-100, 80);
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("pump");
  });

  it("a recipe's own OFF order is not a wall event", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    h.order("pump", false, { kind: "recipe", instanceId: "i1" });
    h.feedState("pump", false);
    h.run(-1000, 80);
    // No manual-override revocation: the recipe did it, not the wall.
    expect(h.revokedEvents().filter((e) => e.reason === "manual-override")).toHaveLength(0);
  });

  // ── Comfort audit (review decision 3) ─────────────────────

  it("journals comfort-off-after-revoke when the claiming recipe kills a comfort load", () => {
    const h = makeHarness({
      profiles: { pac: { class: "comfort", nominalPowerW: 2000, minOnS: 0, minOffS: 0 } },
    });
    h.claim("pacI", { equipmentId: "pac" });
    h.run(-2200, 150);
    h.run(500, 700); // deficit → revoked
    expect(h.revokedEvents()).toHaveLength(1);
    h.order("pac", false, { kind: "recipe", instanceId: "pacI" });
    expect(
      h.arbiter.getPublicState().journal.some((j) => j.kind === "comfort-off-after-revoke"),
    ).toBe(true);
  });

  // ── Learner (review decision 17) ──────────────────────────

  it("learns a trimmed median from sustained samples on run end", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    for (const w of [600, 640, 620, 610, 630]) h.feedLoadPower("pump", w);
    h.arbiter.releaseAllFor("i1");
    expect(h.learnedCalls).toHaveLength(1);
    expect(h.learnedCalls[0].id).toBe("pump");
    expect(h.learnedCalls[0].watts).toBeGreaterThanOrEqual(610);
    expect(h.learnedCalls[0].watts).toBeLessThanOrEqual(630);
    expect(h.learnedCalls[0].runs).toBe(1);
  });

  it("ignores sub-threshold samples so a thermostatic load keeps a correct profile", () => {
    const h = makeHarness({ priority: ["heater"] });
    h.claim("i1", { equipmentId: "heater" }); // nominal 2200, floor 550
    h.run(-2500, 150);
    for (const w of [2200, 2150, 0, 0, 3, 2180]) h.feedLoadPower("heater", w);
    h.arbiter.releaseAllFor("i1");
    expect(h.learnedCalls).toHaveLength(1);
    expect(h.learnedCalls[0].watts).toBeGreaterThanOrEqual(2150);
    // And no watts-divergence: the sustained draw matches the profile.
    expect(h.arbiter.getPublicState().journal.some((j) => j.kind === "watts-divergence")).toBe(
      false,
    );
  });

  // ── Instance lifecycle ────────────────────────────────────

  it("releaseAllFor releases only that instance's claims", () => {
    const h = makeHarness();
    h.claim("a", { equipmentId: "pump" });
    h.claim("b", { equipmentId: "pac" });
    h.run(-3000, 150);
    expect(h.grantedEvents()).toHaveLength(2);
    h.arbiter.releaseAllFor("a");
    const state = h.arbiter.getPublicState();
    expect(state.grants.map((g) => g.equipmentId)).toEqual(["pac"]);
    expect(h.events.filter((e) => e.type === "energy.capacity.released")).toHaveLength(1);
  });

  // ── Timeline pending spans (#584) ─────────────────────────

  it("journals `released` when a pending (never-granted) claim is released (#584)", () => {
    const h = makeHarness();
    const handle = h.claim("i1", { equipmentId: "pump" }); // needs 600+100 W
    h.run(-100, 60); // exporting only 100 W → stays pending, never granted
    expect(h.arbiter.getPublicState().pending.map((p) => p.equipmentId)).toContain("pump");
    // The pending claim opened a `waiting` span (#561)…
    const j0 = h.arbiter.getPublicState().journal;
    expect(j0.filter((d) => d.kind === "waiting" && d.equipmentId === "pump")).toHaveLength(1);
    expect(j0.some((d) => d.kind === "granted" && d.equipmentId === "pump")).toBe(false);

    handle.release();

    // …and releasing it must close that span, or buildLoadTimelines paints the
    // load "en attente" to the window edge forever (the PAC-Piscine bug).
    const j1 = h.arbiter.getPublicState().journal;
    expect(j1.some((d) => d.kind === "released" && d.equipmentId === "pump")).toBe(true);
    expect(h.events.filter((e) => e.type === "energy.capacity.released")).toHaveLength(1);
    expect(h.arbiter.getPublicState().pending.map((p) => p.equipmentId)).not.toContain("pump");
  });

  it("re-journals `waiting` when an unclaimed run ends while a claim stays pending (#584)", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-100, 30); // pending, no grant
    // Recipe runs the pump outside arbitration (off-peak fallback) → opens an
    // unclaimed run that overlays the pending span as "unmanaged".
    h.order("pump", "ON", { kind: "recipe", instanceId: "i1" });
    expect(
      h.arbiter
        .getPublicState()
        .journal.some((d) => d.kind === "unclaimed-run" && d.equipmentId === "pump"),
    ).toBe(true);

    // The run ends while the surplus claim is still pending underneath.
    h.order("pump", "OFF", { kind: "recipe", instanceId: "i1" });

    const j = h.arbiter.getPublicState().journal;
    expect(j.some((d) => d.kind === "unclaimed-run-ended" && d.equipmentId === "pump")).toBe(true);
    // Two `waiting` entries: the initial claim, plus the reopen after the run
    // ended — so the timeline resumes "en attente" instead of falsely idle.
    expect(j.filter((d) => d.kind === "waiting" && d.equipmentId === "pump")).toHaveLength(2);
  });

  // ── Zero-behavior default (acceptance) ────────────────────

  it("disabled arbiter with no profiles produces no events and denies claims", () => {
    const h = makeHarness({ settings: { "energy.arbiter.enabled": "false" } });
    h.run(-2000, 300);
    expect(h.events.filter((e) => e.type !== "energy.arbiter.status")).toHaveLength(0);
    expect(h.claim("i", { equipmentId: "pump" }).deniedReason).toBe("arbiter-disabled");
  });

  // ── The heat-wave day, end to end (worked example 3) ──────

  it("replays the two-consumer day without synchronized oscillation", () => {
    const h = makeHarness({
      priority: ["pac", "pump"],
      profiles: {
        pac: { class: "comfort", nominalPowerW: 2000, minOnS: 0, minOffS: 0 },
        pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
      },
    });
    h.claim("pacI", { equipmentId: "pac" });
    h.claim("pumpI", { equipmentId: "pump" });
    // Morning ramp: both granted.
    h.run(-3000, 200);
    expect(h.grantedEvents()).toHaveLength(2);
    // Both loads run: export collapses to near zero for half an hour. The
    // old per-recipe threshold logic oscillated here; the arbiter must not.
    h.run(-50, 1800);
    expect(h.revokedEvents()).toHaveLength(0);
    // Lunch hob: +2.8 kW import sustained → bottom-up revocations.
    h.run(2800, 700);
    const lunchtime = h.revokedEvents();
    expect(lunchtime.length).toBeGreaterThanOrEqual(1);
    expect(lunchtime[0].equipmentId).toBe("pump");
    // Hob off, sun still up: pump re-granted, exactly one grant per load —
    // no grant/revoke churn.
    h.run(-1200, 300);
    const grantsPerEq = h.grantedEvents().reduce<Record<string, number>>((acc, e) => {
      acc[e.equipmentId] = (acc[e.equipmentId] ?? 0) + 1;
      return acc;
    }, {});
    expect(grantsPerEq.pump).toBeLessThanOrEqual(2);
    expect(grantsPerEq.pac).toBeLessThanOrEqual(2);
  });
});

// ============================================================
// Regression + coverage from the critical review pass (2026-08-12).
// Each test below locks a fix or fills a false-green gap the review found.
// ============================================================

describe("capacity arbiter — review hardening", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // core review #1 — the divergence-timer staleness bug: a load idle+OFF
  // before it is granted must NOT be suspended the instant it is granted.
  it("does not suspend a freshly-granted load that was reported OFF before the grant", () => {
    const h = makeHarness();
    h.feedState("pump", false); // idle + reported off, long before any claim
    h.run(-1000, 300); // 5 min of OFF while unclaimed
    const revoked = vi.fn();
    h.claim("i1", { equipmentId: "pump", onRevoked: revoked });
    h.run(-1000, 150); // granted
    expect(h.grantedEvents()).toHaveLength(1);
    // The recipe's onGranted turns the load on; the device confirms ON well
    // within divergenceConfirmS.
    h.feedState("pump", true);
    h.run(-1000, 120);
    expect(revoked).not.toHaveBeenCalled();
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
  });

  // integration review H1 — a numeric non-state binding (current/voltage) at 0
  // must never be read as a wall-switch OFF (thermostatic cutoff false positive).
  it("ignores a numeric binding reading 0 for divergence (thermostatic cutoff)", () => {
    const h = makeHarness();
    const revoked = vi.fn();
    h.claim("i1", { equipmentId: "heater", onRevoked: revoked });
    h.run(-3000, 150); // granted
    h.order("heater", true, { kind: "recipe", instanceId: "i1" });
    // The resistor's own thermostat opens: a `current` binding drops to 0
    // while the relay `state` stays on. Pre-fix this faked a wall OFF.
    for (let i = 0; i < 12; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-3000);
      h.eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: "heater",
        alias: "current",
        value: 0,
        previous: null,
      });
    }
    expect(revoked).not.toHaveBeenCalledWith("manual-override");
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
  });

  // test review H1 — tier-2 (learned nominal) is actually used for the
  // reservation once the live clamp goes silent.
  it("reserves the learned nominal when the live clamp goes silent, else declared", () => {
    const h = makeHarness({
      profiles: { pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 } },
    });
    h.equipments.get("pump")!.energyProfile!.learned = {
      watts: 550,
      atIso: "2026-08-12T09:00:00Z",
      runs: 3,
    };
    h.claim("i1", { equipmentId: "pump" });
    // Keep the clamp reporting through the engage hold so tier 1 stays fresh.
    for (let i = 0; i < 15; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-2000);
      h.feedLoadPower("pump", 900);
    }
    expect(h.arbiter.getPublicState().grants[0].watts).toBe(900);
    // Let the clamp go silent past the freshness window → tier 2 (learned).
    for (let i = 0; i < 14; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-2000);
    }
    expect(h.arbiter.getPublicState().grants[0].watts).toBe(550);
  });

  // core review #2 — a callback that releases a sibling claim mid-pass must
  // not cause a revoke-after-release, a duplicate event, or an orphan record.
  it("a callback releasing a sibling claim does not double-fire or orphan it", () => {
    const h = makeHarness({
      priority: ["pac", "pump"],
      profiles: {
        pac: { class: "comfort", nominalPowerW: 2000, minOnS: 0, minOffS: 0 },
        pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
      },
    });
    const pacRevoked = vi.fn();
    // Holder so the pump's onRevoked can reference pac's handle, which is
    // created after it (the closure captures the box, not a value).
    const box: { pac?: ReturnType<typeof h.claim> } = {};
    h.claim("i1", {
      equipmentId: "pump",
      onRevoked: () => box.pac?.release(), // sibling release from inside a callback
    });
    box.pac = h.claim("i1", { equipmentId: "pac", onRevoked: pacRevoked });
    h.run(-3000, 150);
    expect(h.grantedEvents()).toHaveLength(2);
    // Deficit → release pass revokes pump (bottom); its callback releases pac.
    h.run(2000, 700);
    expect(pacRevoked).not.toHaveBeenCalled(); // released, never revoked
    expect(h.revokedEvents().filter((e) => e.equipmentId === "pac")).toHaveLength(0);
    expect(h.events.filter((e) => e.type === "energy.capacity.released")).toHaveLength(1);
    expect(h.arbiter.getPublicState().grants.some((g) => g.equipmentId === "pac")).toBe(false);
  });

  // core review #3 — disabling a profile mid-grant releases the claim.
  it("revokes a granted claim when its equipment profile is disabled", () => {
    const h = makeHarness();
    const revoked = vi.fn();
    h.claim("i1", { equipmentId: "pump", onRevoked: revoked });
    h.run(-1000, 150);
    expect(h.grantedEvents()).toHaveLength(1);
    h.equipments.get("pump")!.energyProfile = undefined; // admin turns it off
    h.eventBus.emit({ type: "equipment.updated", equipment: h.equipments.get("pump")! as never });
    expect(revoked).toHaveBeenCalledWith("disabled");
    expect(h.arbiter.getPublicState().grants).toHaveLength(0);
  });

  // core review #4 — a negative live-draw sample never yields negative
  // reservation (which would inflate the deficit).
  it("clamps a negative live draw to zero in the reservation", () => {
    const h = makeHarness({
      profiles: { pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 } },
    });
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    h.feedLoadPower("pump", -50); // bidirectional-clamp noise
    h.feedMeter(-1000);
    const st = h.arbiter.getPublicState();
    // The clamp lives in the reservation, now surfaced on the grant's effective
    // watts (not on availableSurplusW, which is the raw grid balance since
    // #563): a −50 W sample reserves 0, never a negative draw that would
    // inflate the internal deficit.
    expect(st.grants[0]?.watts).toBe(0);
    // The displayed surplus is the true grid export, unaffected by the draw.
    expect(st.availableSurplusW).toBe(1000);
  });

  // test review M2 — the manual-override suspension actually expires after
  // overrideTtlS (7200 s), it is not permanent.
  it("expires a manual-override suspension after overrideTtlS", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    h.order("pump", false, { kind: "manual" });
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(1);
    vi.advanceTimersByTime(7_210_000); // past 2 h; overrides expire even while stale
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
  });

  // test review M5 — toleratedImportW widens engage by *exactly* that amount:
  // the same surplus that grants with tolerance stays pending without it.
  it("toleratedImportW is what makes the difference at the engage boundary", () => {
    const withTol = makeHarness({ priority: ["heater"] });
    withTol.claim("i1", { equipmentId: "heater", toleratedImportW: 200 }); // need 2100
    withTol.run(-2150, 200);
    expect(withTol.grantedEvents()).toHaveLength(1);

    const without = makeHarness({ priority: ["heater"] });
    without.claim("i1", { equipmentId: "heater", toleratedImportW: 0 }); // need 2300
    without.run(-2150, 200);
    expect(without.grantedEvents()).toHaveLength(0);
  });

  // test review M6 — preemption can revoke MORE than one victim in a pass.
  it("preempts two lower grants when one victim is not enough", () => {
    const h = makeHarness({
      priority: ["pac", "pump", "heater"],
      profiles: {
        pac: { class: "comfort", nominalPowerW: 900, minOnS: 0, minOffS: 0 },
        pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
        heater: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
      },
    });
    h.claim("pumpI", { equipmentId: "pump" });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-1500, 150); // both granted
    expect(h.grantedEvents()).toHaveLength(2);
    // Simulate them consuming: export collapses to ~100 W. pac (need 1000)
    // arrives; shortfall 900 needs BOTH 600 W victims.
    h.claim("pacI", { equipmentId: "pac" });
    h.run(-100, 130); // the shortfall is coverable for the engage hold
    const preempts = h.revokedEvents().filter((e) => e.reason === "priority-preempted");
    expect(preempts).toHaveLength(2);
    expect(preempts.map((e) => e.equipmentId).sort()).toEqual(["heater", "pump"]);
  });

  // test review M4 — journal + event carry the claim note and effective watts.
  it("carries the claim note through the journal and the granted event", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump", note: "precool boost" });
    h.run(-1000, 150);
    const granted = h.grantedEvents()[0];
    expect(granted.note).toBe("precool boost");
    const entry = h.arbiter
      .getPublicState()
      .journal.find((j) => j.kind === "granted" && j.equipmentId === "pump");
    expect(entry?.note).toBe("precool boost");
    expect(entry?.watts).toBe(600);
  });

  // second-audit gap — a callback that claims a sibling re-enters evaluate();
  // the coalescing must prevent the nested pass from spending headroom the
  // outer pass has not yet debited (double-spend), so only what fits is granted.
  it("does not double-spend headroom when a grant callback claims a sibling", () => {
    const h = makeHarness({
      priority: ["pac", "pump"],
      profiles: {
        pac: { class: "comfort", nominalPowerW: 2000, minOnS: 0, minOffS: 0 },
        pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 },
      },
    });
    // Surplus fits pac (2000) but not also pump (would need 2600). pac's
    // onGranted claims pump from inside the grant pass (re-entrant evaluate).
    h.claim("i1", {
      equipmentId: "pac",
      onGranted: () => h.claim("i1", { equipmentId: "pump" }),
    });
    h.run(-2200, 200);
    const granted = h.grantedEvents().map((e) => e.equipmentId);
    expect(granted).toContain("pac");
    expect(granted).not.toContain("pump"); // 2200 < 2000+600, no double-spend
    // And no runaway: pac granted exactly once.
    expect(h.grantedEvents().filter((e) => e.equipmentId === "pac")).toHaveLength(1);
  });

  // second-audit gap — a shadow instance must never arbitrate, whatever the
  // stored setting says. Control (claims/grants) stays inert...
  it("never arbitrates in shadow mode even when the setting is enabled", () => {
    const h = makeHarness({ shadow: true });
    const denied = h.claim("i1", { equipmentId: "pump" });
    expect(denied.deniedReason).toBe("arbiter-disabled");
    h.run(-3000, 200);
    expect(h.grantedEvents()).toHaveLength(0);
  });

  // spec 148 — ...but the read-only surface stays visible so it can be QA'd on
  // a shadow (spec 124: "fully usable as a UI"). The display flag tracks the
  // configured setting, decoupled from the shadow-forced control gate.
  it("still reports enabled in the read model on a shadow when the setting is on", () => {
    const enabledShadow = makeHarness({ shadow: true });
    expect(enabledShadow.arbiter.getPublicState().enabled).toBe(true);
    const disabledShadow = makeHarness({
      shadow: true,
      settings: { "energy.arbiter.enabled": "false" },
    });
    expect(disabledShadow.arbiter.getPublicState().enabled).toBe(false);
  });

  // test review M1 — the EMA is a real low-pass filter at the default 60 s
  // (every other test runs at smoothingS=1 where it is a pass-through).
  it("lags the meter under the default smoothing rather than snapping", () => {
    const h = makeHarness({ settings: { "energy.arbiter.smoothingS": "60" } });
    h.run(-2000, 600); // settle EMA near exporting 2000 W
    const settled = h.arbiter.getPublicState().availableSurplusW ?? 0;
    expect(settled).toBeGreaterThan(1500);
    // A single "export gone" sample, 10 s later so the EMA alpha is non-zero.
    vi.advanceTimersByTime(10_000);
    h.feedMeter(0);
    const afterStep = h.arbiter.getPublicState().availableSurplusW ?? 0;
    // Smoothed: still sees most of the surplus one sample later, not snapped to 0.
    expect(afterStep).toBeGreaterThan(1000);
    expect(afterStep).toBeLessThan(settled);
  });
});

// ============================================================
// #543 — restart during an unclaimed run: rehydration from the
// persisted journal so the first observed OFF closes the span.
// ============================================================

describe("capacity arbiter — unclaimed-run rehydration on restart (#543)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const dec = (
    kind: ArbiterDecisionKind,
    equipmentId: string,
    atIso: string,
    running?: boolean,
  ): ArbiterDecision => ({ kind, equipmentId, equipmentName: equipmentId, atIso, running });

  const endedCount = (h: ReturnType<typeof makeHarness>) =>
    h.arbiter.getPublicState().journal.filter((j) => j.kind === "unclaimed-run-ended").length;

  it("a reported OFF after restart closes a rehydrated open run and repaints the timeline", () => {
    const h = makeHarness({
      journal: [dec("unclaimed-run", "pump", "2026-08-12T08:00:00.000Z")],
    });
    // Rehydration itself journals nothing.
    expect(h.journalRows).toHaveLength(1);

    h.feedState("pump", false);
    expect(endedCount(h)).toBe(1);

    // The span now has an end: quarters after the OFF paint idle, the run
    // before it stays unmanaged. (Advance past the quarter boundary — the
    // window is quantized to :15 steps and a cell only shows events strictly
    // before its end.)
    vi.advanceTimersByTime(15 * 60_000);
    const tl = h.arbiter.getTimeline(Date.now(), 6);
    const pump = tl.loads.find((l) => l.equipmentId === "pump");
    expect(pump?.quarters.at(-1)).toBe("idle");
    // Mid-run quarter (window 04:15-10:15, run 08:00-10:00): still unmanaged.
    expect(pump?.quarters[16]).toBe("unmanaged");
  });

  it("an OFF order after restart closes a rehydrated open run (manual OFF journals suspended running=false after it)", () => {
    const h = makeHarness({
      journal: [dec("unclaimed-run", "pump", "2026-08-12T08:00:00.000Z")],
    });
    h.order("pump", false, { kind: "manual" });
    // Newest-first public journal: the suspension is journaled after the close.
    const kinds = h.arbiter.getPublicState().journal.map((j) => j.kind);
    expect(kinds.slice(0, 2)).toEqual(["suspended", "unclaimed-run-ended"]);
    const suspended = h.arbiter.getPublicState().journal.find((j) => j.kind === "suspended");
    expect(suspended?.running).toBe(false);
  });

  it("#604 — a granted tail with no live claim is closed with a reset on startup", () => {
    const h = makeHarness({
      journal: [dec("granted", "pump", "2026-08-12T08:00:00.000Z")],
    });
    // start() journaled exactly one reset closing the phantom grant.
    const resets = h.journalRows.filter((d) => d.kind === "reset" && d.equipmentId === "pump");
    expect(resets).toHaveLength(1);
    expect(h.arbiter.getPublicState().journal[0]?.kind).toBe("reset");
    // The timeline no longer paints the grant forward to now.
    vi.advanceTimersByTime(15 * 60_000);
    const tl = h.arbiter.getTimeline(Date.now(), 6);
    const pump = tl.loads.find((l) => l.equipmentId === "pump");
    expect(pump?.quarters.at(-1)).toBe("idle");
  });

  it("#604 + spec 164 — a granted-IDLE tail with no live claim is closed on startup", () => {
    // A grant whose last journal row is a `draw-stopped` sits in `granted-idle`,
    // which is still a grant: without a closing `reset` the ribbon paints the
    // muted green from the restart to now for ever, and `grantedS` bills it.
    const h = makeHarness({
      journal: [
        dec("granted", "pump", "2026-08-12T08:00:00.000Z"),
        dec("draw-stopped", "pump", "2026-08-12T08:10:00.000Z"),
      ],
    });
    const resets = h.journalRows.filter((d) => d.kind === "reset" && d.equipmentId === "pump");
    expect(resets).toHaveLength(1);
    vi.advanceTimersByTime(15 * 60_000);
    const tl = h.arbiter.getTimeline(Date.now(), 6);
    expect(tl.loads.find((l) => l.equipmentId === "pump")?.quarters.at(-1)).toBe("idle");
  });

  it("#604 — a pending (waiting) tail with no live claim is closed on startup", () => {
    const h = makeHarness({
      journal: [dec("waiting", "pump", "2026-08-12T08:00:00.000Z")],
    });
    expect(h.journalRows.filter((d) => d.kind === "reset")).toHaveLength(1);
  });

  it("#604 — an already-closed tail is NOT reset on startup", () => {
    const h = makeHarness({
      journal: [
        dec("granted", "pump", "2026-08-12T08:00:00.000Z"),
        dec("released", "pump", "2026-08-12T09:00:00.000Z"),
      ],
    });
    expect(h.journalRows.some((d) => d.kind === "reset")).toBe(false);
  });

  it("#604 — an unmanaged (unclaimed-run) tail is left to rehydration, not reset", () => {
    const h = makeHarness({
      journal: [dec("unclaimed-run", "pump", "2026-08-12T08:00:00.000Z")],
    });
    expect(h.journalRows.some((d) => d.kind === "reset")).toBe(false);
  });

  it.each([
    ["unclaimed-run-ended", dec("unclaimed-run-ended", "pump", "2026-08-12T08:30:00.000Z")],
    ["granted", dec("granted", "pump", "2026-08-12T08:30:00.000Z")],
    ["suspended running=false", dec("suspended", "pump", "2026-08-12T08:30:00.000Z", false)],
    ["resumed running=false", dec("resumed", "pump", "2026-08-12T08:30:00.000Z", false)],
  ])("a run already closed in the journal by %s is not rehydrated", (_label, closing) => {
    const h = makeHarness({
      journal: [dec("unclaimed-run", "pump", "2026-08-12T08:00:00.000Z"), closing],
    });
    const before = endedCount(h);
    h.feedState("pump", false);
    expect(endedCount(h)).toBe(before); // OFF journals nothing — no open run
  });

  it.each([
    ["suspended running=true", dec("suspended", "pump", "2026-08-12T08:30:00.000Z", true)],
    ["suspended legacy running unknown", dec("suspended", "pump", "2026-08-12T08:30:00.000Z")],
    ["resumed running=true", dec("resumed", "pump", "2026-08-12T08:30:00.000Z", true)],
    ["resumed legacy running unknown", dec("resumed", "pump", "2026-08-12T08:30:00.000Z")],
  ])("a %s entry does NOT close the pending run", (_label, entry) => {
    const h = makeHarness({
      journal: [dec("unclaimed-run", "pump", "2026-08-12T08:00:00.000Z"), entry],
    });
    h.feedState("pump", false);
    expect(endedCount(h)).toBe(1); // still open → the OFF closes it
  });

  it("only the last unresolved unclaimed-run per equipment counts across cycles", () => {
    const h = makeHarness({
      journal: [
        dec("unclaimed-run", "pump", "2026-08-12T07:00:00.000Z"),
        dec("unclaimed-run-ended", "pump", "2026-08-12T07:30:00.000Z"),
        dec("unclaimed-run", "pump", "2026-08-12T08:00:00.000Z"),
      ],
    });
    h.feedState("pump", false);
    expect(endedCount(h)).toBe(2); // the seeded one + exactly one new close
    h.feedState("pump", false);
    expect(endedCount(h)).toBe(2); // idempotent — the set is empty now
  });

  it("rehydrates from the store even when the opening entry fell off the in-memory ring cap", () => {
    // 250 later entries for another equipment push the pump's opening entry
    // beyond loadRecent(200) — the store range scan must still see it.
    const filler = Array.from({ length: 250 }, (_, i) =>
      dec(
        "denied",
        "heater",
        `2026-08-12T09:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
      ),
    );
    const h = makeHarness({
      journal: [dec("unclaimed-run", "pump", "2026-08-12T08:00:00.000Z"), ...filler],
    });
    h.feedState("pump", false);
    expect(h.journalRows.filter((j) => j.kind === "unclaimed-run-ended")).toHaveLength(1);
  });

  it("an open run for an equipment that no longer exists is skipped", () => {
    const h = makeHarness({
      journal: [dec("unclaimed-run", "ghost", "2026-08-12T08:00:00.000Z")],
    });
    // The Set stayed empty: the rehydration log line (emitted only when at
    // least one run was rehydrated) is absent, and nothing was journaled.
    expect(h.logLines.filter((l) => l.msg?.includes("rehydrated"))).toHaveLength(0);
    expect(h.journalRows).toHaveLength(1);
    h.feedState("pump", false);
    expect(endedCount(h)).toBe(0);
  });

  it("a load still running across the restart does not journal a duplicate unclaimed-run on the next recipe ON", () => {
    const h = makeHarness({
      journal: [dec("unclaimed-run", "pump", "2026-08-12T08:00:00.000Z")],
    });
    h.order("pump", true, { kind: "recipe", instanceId: "i1" });
    const runs = h.arbiter.getPublicState().journal.filter((j) => j.kind === "unclaimed-run");
    expect(runs).toHaveLength(1); // the rehydrated one, no duplicate
    h.feedState("pump", false);
    expect(endedCount(h)).toBe(1); // the original span finally closes
  });

  it("entries older than the 84h lookback are ignored, entries inside it count", () => {
    const h = makeHarness({
      journal: [dec("unclaimed-run", "pump", "2026-08-08T08:00:00.000Z")], // 98h old
    });
    h.feedState("pump", false);
    expect(endedCount(h)).toBe(0); // not rehydrated → nothing to close

    // 80h old — still paintable by the deepest timeline page (48h depth +
    // 12h window + 24h entering-state lookback), so it must rehydrate.
    const h2 = makeHarness({
      journal: [dec("unclaimed-run", "pump", "2026-08-09T02:00:00.000Z")],
    });
    h2.feedState("pump", false);
    expect(endedCount(h2)).toBe(1);
  });
});

describe("idle roster (#561)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists every declared priority load that holds no claim, at its rating", () => {
    const h = makeHarness();
    const { idle } = h.arbiter.getPublicState();
    expect(idle.map((i) => i.equipmentId).sort()).toEqual(["heater", "pac", "pump"]);
    expect(idle.find((i) => i.equipmentId === "pump")).toMatchObject({
      equipmentName: "Pompe Piscine",
      watts: 600,
      toleratedImportW: 0,
      runningUnmanaged: false,
    });
  });

  it("reports an at-rest load's rating, not its ~0 W live draw (#561 review)", () => {
    const h = makeHarness();
    // A metered load that is off reports ~0 W on its power binding; the roster
    // must still show its rating, not "0 W".
    h.feedLoadPower("pump", 3);
    const idle = h.arbiter.getPublicState().idle.find((i) => i.equipmentId === "pump");
    expect(idle?.watts).toBe(600); // nominal, not the 3 W live reading
    expect(idle?.runningUnmanaged).toBe(false);
  });

  it("reflects the live draw for a load running outside arbitration", () => {
    const h = makeHarness();
    h.order("heater", "ON", { kind: "recipe", instanceId: "r1" }); // unclaimed run
    h.feedLoadPower("heater", 2100); // real draw diverges from the 2200 nominal
    const idle = h.arbiter.getPublicState().idle.find((i) => i.equipmentId === "heater");
    expect(idle?.runningUnmanaged).toBe(true);
    expect(idle?.watts).toBe(2100); // live draw, not the nominal
  });

  it("carries the load's tolerated import from its energy profile", () => {
    const h = makeHarness({
      profiles: {
        pump: {
          class: "deferrable",
          nominalPowerW: 600,
          minOnS: 900,
          minOffS: 300,
          toleratedImportW: 300,
        },
      },
    });
    expect(
      h.arbiter.getPublicState().idle.find((i) => i.equipmentId === "pump")?.toleratedImportW,
    ).toBe(300);
  });

  it("drops a load from idle once it is pending, then once it is granted", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.feedMeter(-100); // below need → pending
    let state = h.arbiter.getPublicState();
    expect(state.idle.some((i) => i.equipmentId === "pump")).toBe(false);
    expect(state.pending.some((p) => p.equipmentId === "pump")).toBe(true);
    h.run(-1000, 200); // ample surplus → grant
    state = h.arbiter.getPublicState();
    expect(state.grants.some((g) => g.equipmentId === "pump")).toBe(true);
    expect(state.idle.some((i) => i.equipmentId === "pump")).toBe(false);
  });

  it("flags a claimless load a recipe is running as running outside arbitration", () => {
    const h = makeHarness();
    h.order("heater", "ON", { kind: "recipe", instanceId: "r1" });
    expect(
      h.arbiter.getPublicState().idle.find((i) => i.equipmentId === "heater")?.runningUnmanaged,
    ).toBe(true);
  });

  it("excludes a suspended load from idle", () => {
    const h = makeHarness();
    h.order("pump", "OFF", { kind: "manual" }); // manual → suspend
    const state = h.arbiter.getPublicState();
    expect(state.suspensions.some((s) => s.equipmentId === "pump")).toBe(true);
    expect(state.idle.some((i) => i.equipmentId === "pump")).toBe(false);
  });
});

describe("waiting journal (#561)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("journals a waiting decision when a fresh claim stays pending", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.feedMeter(-100); // not enough (needs 700)
    expect(
      h.arbiter
        .getPublicState()
        .journal.some((j) => j.kind === "waiting" && j.equipmentId === "pump"),
    ).toBe(true);
  });

  it("skips the waiting journal when the claim is granted on the spot", () => {
    const h = makeHarness({ settings: { "energy.arbiter.engageHoldS": "0" } });
    h.feedMeter(-1000); // 1 kW export already present
    h.claim("i1", { equipmentId: "pump" }); // hold 0 + ample surplus → granted inside claim()
    const state = h.arbiter.getPublicState();
    expect(state.grants.some((g) => g.equipmentId === "pump")).toBe(true);
    expect(
      state.journal.filter((j) => j.kind === "waiting" && j.equipmentId === "pump"),
    ).toHaveLength(0);
  });

  it("re-journals waiting after a surplus-deficit revoke leaves the claim pending", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150); // grant (~t=130s)
    expect(h.grantedEvents()).toHaveLength(1);
    // Sustained import: past releaseHold (600 s) AND past minOnS (900 s from the
    // grant) so the anti-short-cycle guard no longer blocks the revoke.
    h.run(700, 1100);
    const journal = h.arbiter.getPublicState().journal;
    expect(journal.some((j) => j.kind === "revoked" && j.equipmentId === "pump")).toBe(true);
    // Two waiting entries: the initial claim, and the reopen after the revoke.
    expect(journal.filter((j) => j.kind === "waiting" && j.equipmentId === "pump").length).toBe(2);
  });
});

// ============================================================
// Spec 165 — one resolved load state for the roster and the ribbon
// ============================================================

describe("resolved load roster (spec 165)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The row for one equipment in the resolved roster. */
  const row = (h: ReturnType<typeof makeHarness>, id: string) =>
    h.arbiter.getPublicState().loads.find((l) => l.equipmentId === id);

  it("resolves a granted load as granted, with its reserved watts", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 140);
    const r = row(h, "pump");
    expect(r?.state).toBe("granted");
    expect(r?.watts).toBe(600);
    expect(r?.sinceIso).toBeTruthy();
    // #807 - the need is now filled on a grant too (600 + 100 margin); what a
    // grant has nothing left to wait for is the SHORTFALL.
    expect(r?.needW).toBe(700);
    expect(r?.shortfallW).toBeNull();
  });

  it("resolves a granted load measured idle as granted-idle (spec 164 parity)", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("heaterI", { equipmentId: "heater" });
    h.run(-5000, 150);
    expect(row(h, "heater")?.state).toBe("granted");
    // Its breaker is open: the load draws nothing for well over the window.
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 0);
    }
    // This is issue #732: the ribbon knew, the roster did not.
    expect(row(h, "heater")?.state).toBe("granted-idle");
  });

  it("keeps a granted load with no measurement at granted, never granted-idle", () => {
    // `lamp` has no power binding at all, so the arbiter never learns whether
    // it consumes: the surface must not claim knowledge it does not have.
    const h = makeHarness({
      priority: ["lamp"],
      profiles: { lamp: { class: "deferrable", nominalPowerW: 100, minOnS: 0, minOffS: 0 } },
    });
    h.equipments.set("lamp", {
      ...(h.equipments.get("lamp") as unknown as Record<string, unknown>),
      energyProfile: { class: "deferrable", nominalPowerW: 100, minOnS: 0, minOffS: 0 },
    } as never);
    h.claim("lampI", { equipmentId: "lamp" });
    h.run(-1000, 300);
    expect(row(h, "lamp")?.state).toBe("granted");
  });

  it("resolves a waiting claim as pending, with the surplus it waits for", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "heater", watts: 2200 });
    h.run(200, 60); // importing: nothing can be granted
    const r = row(h, "heater");
    expect(r?.state).toBe("pending");
    expect(r?.needW).toBeGreaterThan(0);
    expect(r?.reasonWaiting).toContain("insufficient-surplus");
  });

  it("resolves a claimless load with a profile as idle, showing its rating", () => {
    const h = makeHarness();
    const r = row(h, "pump");
    expect(r?.state).toBe("idle");
    // The rating, not the ~0 W a metered load reports while off (#561).
    expect(r?.watts).toBe(600);
  });

  it("lists every declared load, in configured priority order (#616)", () => {
    const h = makeHarness({ priority: ["heater", "pac", "pump"] });
    expect(h.arbiter.getPublicState().loads.map((l) => l.equipmentId)).toEqual([
      "heater",
      "pac",
      "pump",
    ]);
  });

  it("resolves a suspended load as suspended, with no figures and no duplicate row", () => {
    const h = makeHarness();
    // A pending claim placed before the manual order lingers behind the
    // suspension; the suspension is the truthful dominant state.
    h.claim("i1", { equipmentId: "pump" });
    h.run(200, 30);
    h.order("pump", false, { kind: "manual", instanceId: undefined });
    const rows = h.arbiter.getPublicState().loads.filter((l) => l.equipmentId === "pump");
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe("suspended");
    expect(rows[0].untilIso).toBeTruthy();
    expect(rows[0].watts).toBeNull();
  });

  it("keeps the deprecated arrays in step with the resolved roster", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 140);
    const state = h.arbiter.getPublicState();
    // FR-7 — external readers keep working until the removal spec.
    expect(state.grants.map((g) => g.equipmentId)).toEqual(["pump"]);
    expect(state.loads.filter((l) => l.state === "granted").map((l) => l.equipmentId)).toEqual([
      "pump",
    ]);
  });
});

describe("dormancy in the read model (spec 165, #577)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T22:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is dormant at night with no surplus, and reads a waiting claim as idle", () => {
    const h = makeHarness({ daylight: false });
    h.claim("i1", { equipmentId: "heater", watts: 2200 });
    h.run(200, 60); // importing, after sunset
    const state = h.arbiter.getPublicState();
    expect(state.dormant).toBe(true);
    // Not "waiting for a surplus that cannot come before sunrise".
    expect(state.loads.find((l) => l.equipmentId === "heater")?.state).toBe("idle");
  });

  it("is NOT dormant when a battery exports at night", () => {
    const h = makeHarness({ daylight: false });
    h.run(-800, 60);
    expect(h.arbiter.getPublicState().dormant).toBe(false);
  });

  it("is NOT dormant in daylight", () => {
    const h = makeHarness({ daylight: true });
    h.run(200, 60);
    expect(h.arbiter.getPublicState().dormant).toBe(false);
  });

  it("is NOT dormant when daylight is unknown (no home coordinates)", () => {
    const h = makeHarness({ daylight: null });
    h.run(200, 60);
    expect(h.arbiter.getPublicState().dormant).toBe(false);
  });

  it("is NOT dormant with no sun source injected at all", () => {
    const h = makeHarness();
    h.run(200, 60);
    expect(h.arbiter.getPublicState().dormant).toBe(false);
  });

  it("leaves a load running outside arbitration unmanaged, night or not (#491)", () => {
    const h = makeHarness({ daylight: false });
    h.claim("i1", { equipmentId: "heater", watts: 2200 });
    h.run(200, 30);
    // A recipe drives it as a must-run fallback: it draws power, so it is
    // never "at rest", whatever the hour.
    h.order("heater", true, { kind: "recipe", instanceId: "other" });
    h.run(200, 30);
    const state = h.arbiter.getPublicState();
    expect(state.dormant).toBe(true);
    expect(state.loads.find((l) => l.equipmentId === "heater")?.state).toBe("unmanaged");
  });
});

describe("roster coverage outside the configured priority (spec 165 review)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps a granted load that is absent from the priority list", () => {
    // `energy.arbiter.priority` is only written when an admin opens the arbiter
    // settings page; a newly profiled load a recipe claims before that must not
    // vanish from the roster (it was listed, sorted last, before spec 165).
    const h = makeHarness({ priority: ["pac"] });
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 140);
    const state = h.arbiter.getPublicState();
    expect(state.grants.map((g) => g.equipmentId)).toEqual(["pump"]);
    expect(state.loads.map((l) => l.equipmentId)).toEqual(["pac", "pump"]);
    expect(state.loads.find((l) => l.equipmentId === "pump")?.state).toBe("granted");
  });

  it("keeps a suspended load that is absent from the priority list", () => {
    const h = makeHarness({ priority: ["pac"] });
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    h.order("pump", false, { kind: "manual", instanceId: undefined });
    const state = h.arbiter.getPublicState();
    expect(state.suspensions.map((s) => s.equipmentId)).toEqual(["pump"]);
    expect(state.loads.find((l) => l.equipmentId === "pump")?.state).toBe("suspended");
  });

  it("does not invent a row for a load with neither profile, claim nor suspension", () => {
    const h = makeHarness({ priority: ["pac", "lamp"] });
    expect(h.arbiter.getPublicState().loads.map((l) => l.equipmentId)).toEqual(["pac"]);
  });
});

describe("sunset reaches an open tab (spec 165 review)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T19:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const statusEvents = (h: ReturnType<typeof makeHarness>) =>
    h.events.filter((e) => e.type === "energy.arbiter.status");

  it("emits a status event when dormancy flips with no meter change", () => {
    const h = makeHarness({ daylight: true });
    h.run(200, 60); // importing, in daylight: not dormant
    expect(h.arbiter.getPublicState().dormant).toBe(false);
    const before = statusEvents(h).length;

    // The sun sets. The meter says exactly the same thing it said a minute ago,
    // so the 25 W-quantized guard alone would emit nothing and an open tab
    // would keep showing the deficit sticker.
    h.setDaylight(false);
    h.run(200, 30);

    expect(h.arbiter.getPublicState().dormant).toBe(true);
    expect(statusEvents(h).length).toBeGreaterThan(before);
  });

  it("still coalesces status events when nothing changes at all", () => {
    const h = makeHarness({ daylight: false });
    h.run(200, 60);
    const before = statusEvents(h).length;
    h.run(200, 60);
    expect(statusEvents(h).length).toBe(before);
  });
});

describe("ribbon lanes follow the roster (spec 165 review)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens a timeline lane for a granted load absent from the priority list", () => {
    // The roster appends a claimed load that no admin ever ordered in the
    // settings page. Building the lanes from `config.priority` alone left that
    // roster row with nothing under it in the ribbon.
    const h = makeHarness({ priority: ["pac"] });
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 140);

    const roster = h.arbiter.getPublicState().loads.map((l) => l.equipmentId);
    const lanes = h.arbiter.getTimeline(Date.now(), 6).loads.map((l) => l.equipmentId);
    expect(roster).toEqual(["pac", "pump"]);
    expect(lanes).toEqual(roster);
  });

  it("opens a lane for a suspended load absent from the priority list", () => {
    const h = makeHarness({ priority: ["pac"] });
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 150);
    h.order("pump", false, { kind: "manual", instanceId: undefined });

    const roster = h.arbiter.getPublicState().loads.map((l) => l.equipmentId);
    const lanes = h.arbiter.getTimeline(Date.now(), 6).loads.map((l) => l.equipmentId);
    expect(roster).toContain("pump");
    expect(lanes).toEqual(roster);
  });

  it("opens no lane for a load with neither profile, claim nor suspension", () => {
    const h = makeHarness({ priority: ["pac", "lamp"] });
    const lanes = h.arbiter.getTimeline(Date.now(), 6).loads.map((l) => l.equipmentId);
    expect(lanes).toEqual(["pac"]);
    expect(lanes).toEqual(h.arbiter.getPublicState().loads.map((l) => l.equipmentId));
  });
});

describe("dormancy reads the quantized export (spec 165 review)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T22:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const statusEvents = (h: ReturnType<typeof makeHarness>) =>
    h.events.filter((e) => e.type === "energy.arbiter.status");

  it("does not flip dormancy on sub-quantum jitter around zero export", () => {
    // A battery home at night sits at ~0 W and crosses the sign constantly.
    // Comparing the RAW export to 0 flipped `dormant` on every sample, and
    // since dormancy sits in the coalescing key, each flip emitted a status
    // event, which refetches the arbiter read model in every open tab.
    const h = makeHarness({ daylight: false });
    h.run(1, 60); // importing 1 W
    expect(h.arbiter.getPublicState().dormant).toBe(true);
    const before = statusEvents(h).length;

    h.run(-1, 60); // exporting 1 W: same quarter of a quantum, same state
    h.run(1, 60);
    h.run(-12, 60);

    expect(h.arbiter.getPublicState().dormant).toBe(true);
    expect(statusEvents(h).length).toBe(before);
  });

  it("still leaves dormancy behind on a real export at night", () => {
    const h = makeHarness({ daylight: false });
    h.run(1, 60);
    expect(h.arbiter.getPublicState().dormant).toBe(true);
    const before = statusEvents(h).length;

    h.run(-800, 60); // the battery starts pushing: a genuine surplus
    expect(h.arbiter.getPublicState().dormant).toBe(false);
    expect(statusEvents(h).length).toBeGreaterThan(before);
  });
});

// ============================================================
// Spec 166 — claimant-declared need, consulted only without a measurement
// ============================================================

describe("claimant-declared need (spec 166)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A load with no meter of its own: nothing ever calls feedLoadPower for it. */
  const grantUnmetered = (h: ReturnType<typeof makeHarness>, id = "pump") => {
    const handle = h.claim("i1", { equipmentId: id });
    h.run(-5000, 150);
    expect(h.grantedEvents().some((e) => e.equipmentId === id)).toBe(true);
    return handle;
  };

  const state = (h: ReturnType<typeof makeHarness>, id = "pump") =>
    h.arbiter.getPublicState().loads.find((l) => l.equipmentId === id)?.state;

  const drawKinds = (h: ReturnType<typeof makeHarness>) =>
    [...h.arbiter.getPublicState().journal]
      .reverse()
      .filter((j) => j.kind === "draw-stopped" || j.kind === "draw-started")
      .map((j) => j.kind);

  it("1. describes an unmetered load as granted-idle when its claimant declares no need", () => {
    const h = makeHarness();
    const handle = grantUnmetered(h);
    expect(state(h)).toBe("granted");

    handle.reportNeed(false);
    h.run(-5000, 20);

    expect(state(h)).toBe("granted-idle");
    expect(drawKinds(h)).toEqual(["draw-stopped"]);
  });

  it("2. leaves it granted when the claimant declares it needs current", () => {
    const h = makeHarness();
    const handle = grantUnmetered(h);
    handle.reportNeed(true);
    h.run(-5000, 20);
    expect(state(h)).toBe("granted");
  });

  it("3. leaves an unmetered load granted when nothing is declared (unchanged)", () => {
    const h = makeHarness();
    grantUnmetered(h);
    h.run(-5000, 60);
    expect(state(h)).toBe("granted");
    expect(drawKinds(h)).toEqual([]);
  });

  it("4. lets a fresh measurement override a declared need", () => {
    // The recipe wants to heat; the appliance draws nothing. That gap is the
    // whole point of spec 164 (#732) and the declaration must not paper over it.
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    const handle = h.claim("i1", { equipmentId: "heater" });
    h.run(-5000, 150);
    handle.reportNeed(true);
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 0);
    }
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state).toBe(
      "granted-idle",
    );
  });

  it("5. lets a fresh measurement override a declared absence of need", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    const handle = h.claim("i1", { equipmentId: "heater" });
    h.run(-5000, 150);
    handle.reportNeed(false);
    for (let i = 0; i < 40; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state).toBe(
      "granted",
    );
  });

  it("6. hands over to the measurement when one starts arriving", () => {
    // The declaration is a stopgap for a load with no meter. The moment a real
    // measurement shows up it takes the wheel, even mid-grant.
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    const handle = h.claim("i1", { equipmentId: "heater" });
    h.run(-5000, 150);
    handle.reportNeed(false);
    h.run(-5000, 20);
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state).toBe(
      "granted-idle",
    );

    // A meter is bound (or starts reporting) and says the load IS drawing.
    for (let i = 0; i < 40; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state).toBe(
      "granted",
    );
  });

  it("7. holds the measured state through staleness rather than reverting to the declaration", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    const handle = h.claim("i1", { equipmentId: "heater" });
    h.run(-5000, 150);
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    handle.reportNeed(false);
    // The load stops reporting. What the appliance last actually did outranks
    // what the recipe wants, so the state is held, not rewritten: otherwise a
    // load reporting slower than the freshness window would flap between the
    // two sources once per reporting gap, journal entries and all.
    h.run(-5000, 180);
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state).toBe(
      "granted",
    );
  });

  it("8. holds the last state when the measurement goes stale with nothing declared", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("i1", { equipmentId: "heater" });
    h.run(-5000, 150);
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    h.run(-5000, 180);
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state).toBe(
      "granted",
    );
  });

  it("9. ignores a declaration on a pending claim", () => {
    const h = makeHarness();
    const handle = h.claim("i1", { equipmentId: "pump" });
    h.run(400, 60); // importing: the claim stays pending
    expect(handle.status()).toBe("pending");
    expect(() => handle.reportNeed(false)).not.toThrow();
    h.run(-5000, 150); // surplus arrives, the claim is granted
    h.run(-5000, 20);
    // The declaration made while pending was dropped, not stored for later.
    expect(state(h)).toBe("granted");
  });

  it("10. drops a declaration made on a released claim instead of storing it", () => {
    // The weak version of this test asserts the state right after the release,
    // which is `idle` whatever `declaredNeed` holds. What matters is that the
    // dropped declaration cannot be picked up by the NEXT grant.
    const h = makeHarness();
    const handle = grantUnmetered(h);
    handle.release();
    expect(() => handle.reportNeed(false)).not.toThrow();

    h.claim("i2", { equipmentId: "pump" });
    h.run(-5000, 150);
    h.run(-5000, 20);
    expect(state(h)).toBe("granted");
  });

  it("11. does not carry a declaration into a later grant", () => {
    const h = makeHarness();
    const first = grantUnmetered(h);
    first.reportNeed(false);
    h.run(-5000, 20);
    expect(state(h)).toBe("granted-idle");

    first.release();
    const second = h.claim("i2", { equipmentId: "pump" });
    h.run(-5000, 150);
    expect(second.status()).toBe("granted");
    h.run(-5000, 20);
    expect(state(h)).toBe("granted");
  });

  it("12. journals a repeated declaration once", () => {
    const h = makeHarness();
    const handle = grantUnmetered(h);
    handle.reportNeed(false);
    h.run(-5000, 20);
    handle.reportNeed(false);
    h.run(-5000, 20);
    expect(drawKinds(h)).toEqual(["draw-stopped"]);
  });

  it("13. applies each flip at once, without the measurement confirmation window", () => {
    // DRAW_CONFIRM_MS absorbs measurement jitter. A declaration is a statement,
    // not a sample, so it must not wait five minutes to be believed.
    const h = makeHarness();
    const handle = grantUnmetered(h);
    handle.reportNeed(false);
    h.run(-5000, 20);
    expect(state(h)).toBe("granted-idle");
    handle.reportNeed(true);
    h.run(-5000, 20);
    expect(state(h)).toBe("granted");
    expect(drawKinds(h)).toEqual(["draw-stopped", "draw-started"]);
  });

  it("15. lets a slow meter overturn a declaration (F1: no confirmation window)", () => {
    // The meter reports every 180 s, longer than LIVE_DRAW_FRESH_MS (120 s), so
    // most ticks see a stale reading and reset the confirmation window. If the
    // measurement had to serve that window to overturn a declaration, it never
    // could, and a load drawing 2.2 kW would read "granted, consuming nothing"
    // for ever. Z2M defaults to a 3600 s reporting interval, so this is the
    // common configuration, not a corner case.
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    const handle = h.claim("i1", { equipmentId: "heater" });
    h.run(-5000, 150);
    handle.reportNeed(false);
    h.run(-5000, 20);
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state).toBe(
      "granted-idle",
    );

    // Three sparse reports, 180 s apart. Never enough to serve DRAW_CONFIRM_MS.
    for (let round = 0; round < 3; round++) {
      h.feedLoadPower("heater", 2200);
      h.run(-5000, 180);
    }
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state).toBe(
      "granted",
    );
  });

  it("16. overturns a declaration on the FIRST contradicting measurement", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    const handle = h.claim("i1", { equipmentId: "heater" });
    h.run(-5000, 150);
    handle.reportNeed(false);
    h.run(-5000, 20);
    expect(drawKinds(h)).toEqual(["draw-stopped"]);

    // 30 s of measurement, far short of the 5 min window.
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state).toBe(
      "granted",
    );
    expect(drawKinds(h)).toEqual(["draw-stopped", "draw-started"]);
  });

  it("17. journals nothing when a declaration restates what the surface shows (F2)", () => {
    // An unobserved grant already renders as drawing, so declaring `true` on
    // the first tick is not a transition and must not write a journal row.
    const h = makeHarness();
    const handle = grantUnmetered(h);
    handle.reportNeed(true);
    h.run(-5000, 40);
    expect(state(h)).toBe("granted");
    expect(drawKinds(h)).toEqual([]);
  });

  it("14. leaves a measured load with no declaration exactly as spec 164 left it", () => {
    const h = makeHarness({
      profiles: { heater: { class: "deferrable", nominalPowerW: 2200, minOnS: 0, minOffS: 0 } },
    });
    h.claim("i1", { equipmentId: "heater" });
    h.run(-5000, 150);
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 2200);
    }
    expect(drawKinds(h)).toEqual([]);
    for (let i = 0; i < 55; i++) {
      vi.advanceTimersByTime(10_000);
      h.feedMeter(-5000);
      h.feedLoadPower("heater", 0);
    }
    expect(drawKinds(h)).toEqual(["draw-stopped"]);
  });
});

// ============================================================
// #807 — the need is a property of the load (every row that has watts), and
// the gap is what a waiting claim is still short of.
// ============================================================

describe("roster need and shortfall (#807)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const row = (h: ReturnType<typeof makeHarness>, id: string) =>
    h.arbiter.getPublicState().loads.find((l) => l.equipmentId === id);

  it("fills the need of a granted load from the watts the roster shows", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 140);
    const r = row(h, "pump");
    expect(r?.state).toBe("granted");
    // The invariant a reader can check against the two columns beside it:
    // need = watts + margin - tolerated.
    expect(r?.needW).toBe(700); // 600 + 100 - 0
    expect(r?.shortfallW).toBeNull(); // nothing left to wait for
  });

  it("fills the need of an at-rest load from its rating", () => {
    const h = makeHarness();
    const r = row(h, "pump");
    expect(r?.state).toBe("idle");
    expect(r?.needW).toBe(700);
    expect(r?.shortfallW).toBeNull();
  });

  it("subtracts the tolerated import, and does not floor a negative need", () => {
    // A load willing to buy more grid than it draws starts with no surplus at
    // all. The grant pass does not floor that figure (review #6 on spec 140),
    // and neither does the roster: presentation decides how to render it.
    const h = makeHarness({
      profiles: {
        pac: {
          class: "comfort",
          nominalPowerW: 691,
          minOnS: 0,
          minOffS: 0,
          toleratedImportW: 1000,
        },
      },
    });
    const r = row(h, "pac");
    expect(r?.watts).toBe(691);
    expect(r?.toleratedImportW).toBe(1000);
    expect(r?.needW).toBe(-209); // 691 + 100 - 1000
  });

  it("leaves a suspended row with no need, like the figures beside it", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    h.run(200, 30);
    h.order("pump", false, { kind: "manual", instanceId: undefined });
    const r = row(h, "pump");
    expect(r?.state).toBe("suspended");
    expect(r?.watts).toBeNull();
    expect(r?.needW).toBeNull();
    expect(r?.shortfallW).toBeNull();
  });

  it("reports what a waiting claim is short of, against the live headroom", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "heater", watts: 2200 });
    h.run(-1000, 30); // exporting 1 kW, not enough for a 2300 W need
    const r = row(h, "heater");
    expect(r?.state).toBe("pending");
    expect(r?.needW).toBe(2300); // 2200 + 100 - 0
    expect(r?.shortfallW).toBe(1300); // 2300 - 1000
  });

  it("reports no shortfall while a covered claim serves its engage hold", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "heater", watts: 2200 });
    // Surplus covers the need, but engageHoldS (120 s) has not elapsed: the
    // claim is still pending and nothing is missing. The UI reads this as
    // "confirming", not as a zero-watt gap.
    h.run(-5000, 30);
    const r = row(h, "heater");
    expect(r?.state).toBe("pending");
    expect(r?.shortfallW).toBe(0);
  });

  it("exposes when a covered claim's engage hold ends, and no deadline while it is short (#1262)", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "heater", watts: 2200 });
    h.run(-1000, 30); // short of a 2300 W need: no hold running
    expect(row(h, "heater")?.engageAtIso).toBeUndefined();
    h.run(-5000, 10); // covered from this sample on
    const coveredAt = Date.now();
    expect(row(h, "heater")?.engageAtIso).toBe(new Date(coveredAt + 120_000).toISOString());
    expect(h.arbiter.getPublicState().engageHoldS).toBe(120);
    h.run(-1000, 10); // the surplus drops: the hold resets
    expect(row(h, "heater")?.engageAtIso).toBeUndefined();
  });

  it("grants at the hold's deadline, not at the next tick or meter sample (#1262)", () => {
    const h = makeHarness();
    h.claim("i1", { equipmentId: "pump" });
    // Cover the claim between two 10 s ticks, then feed no more samples: only
    // ticks would run the grant pass, landing it up to 10 s late.
    vi.advanceTimersByTime(5_000);
    h.feedMeter(-1000);
    vi.advanceTimersByTime(119_000);
    expect(h.grantedEvents()).toHaveLength(0);
    vi.advanceTimersByTime(1_000); // exactly 120 s after the hold started
    expect(h.grantedEvents()).toHaveLength(1);
  });

  it("drops a hold through a meter outage and restarts it when data returns (#1262)", () => {
    // A hold longer than staleAfterS (300 s), so the meter goes stale before
    // it matures — production runs both at 300 s.
    const h = makeHarness({ settings: { "energy.arbiter.engageHoldS": "600" } });
    h.claim("i1", { equipmentId: "pump" });
    h.run(-1000, 60); // holding, 60 s of 600 served
    expect(row(h, "pump")?.engageAtIso).toBeDefined();
    vi.advanceTimersByTime(310_000); // > staleAfterS with no meter data
    expect(row(h, "pump")?.engageAtIso).toBeUndefined();
    h.feedMeter(-1000); // data returns: the hold starts over, no instant grant
    expect(h.grantedEvents()).toHaveLength(0);
    expect(row(h, "pump")?.engageAtIso).toBe(new Date(Date.now() + 600_000).toISOString());
  });

  it("emits a status event when a claim starts its hold with no surplus move (#1262)", () => {
    // The roster refetches on status events, which fire on a 25 W move; a
    // claim starting its countdown under a steady surplus must count too.
    const h = makeHarness();
    h.run(-1000, 30);
    const statusCount = () => h.events.filter((e) => e.type === "energy.arbiter.status").length;
    const before = statusCount();
    h.claim("i1", { equipmentId: "pump" });
    expect(statusCount()).toBe(before + 1);
    expect(row(h, "pump")?.engageAtIso).toBeDefined();
  });

  it("measures a claimant's shortfall against what the claims ahead of it will take", () => {
    // pac is served first and will spend 2000 W of the 2200 W headroom, so
    // pump is 500 W short — not covered, which is what dividing the global
    // headroom per row would have said.
    const h = makeHarness({ priority: ["pac", "pump"] });
    h.claim("i1", { equipmentId: "pac" });
    h.claim("i2", { equipmentId: "pump" });
    h.run(-2200, 30); // both still pending: engageHoldS is 120 s
    expect(row(h, "pac")?.state).toBe("pending");
    expect(row(h, "pac")?.shortfallW).toBe(0); // 2100 needed, 2200 available
    expect(row(h, "pump")?.state).toBe("pending");
    expect(row(h, "pump")?.shortfallW).toBe(500); // 700 - (2200 - 2000)
  });

  it("counts the claim that has been holding longest as the one about to be served", () => {
    // The pass grants whichever covered claim matures first, not the highest
    // priority: pump has been holding since before pac claimed anything, so it
    // is 20 s from starting. Reserving for pac instead painted an amber gap on
    // a load the engine was seconds from granting, and the roster's reason line
    // then contradicted the engine.
    const h = makeHarness({ priority: ["pac", "pump"] });
    h.claim("i2", { equipmentId: "pump" });
    h.run(-2200, 60);
    h.claim("i1", { equipmentId: "pac" });
    h.run(-2200, 50);
    expect(row(h, "pump")?.state).toBe("pending");
    expect(row(h, "pump")?.shortfallW).toBe(0); // holding, nothing missing
    expect(row(h, "pac")?.shortfallW).toBe(500); // 2100 - (2200 - 600)
  });

  it("does not reserve headroom for a claim the pass would skip on cooldown", () => {
    // pac cannot be granted while its min-off cooldown runs, so `evaluate`
    // skips it without spending anything and the claim behind it still sees
    // the whole surplus. heater's need (2300 W) is NOT covered by the 2200 W
    // on offer, so its engage hold never starts and the two claims fall back
    // to priority order — pac first, which is the only arrangement where this
    // skip decides anything.
    const h = makeHarness({
      priority: ["pac", "heater"],
      // minOnS 0 so the revoke is not shielded; minOffS 600 is the cooldown.
      profiles: { pac: { class: "comfort", nominalPowerW: 2000, minOnS: 0, minOffS: 600 } },
    });
    h.claim("i1", { equipmentId: "pac" });
    h.run(-3000, 150); // pac granted
    expect(row(h, "pac")?.state).toBe("granted");
    h.feedMeter(3000); // deep import: pac is revoked, starting its min-off
    h.run(3000, 620); // past releaseHoldS, into the cooldown
    expect(row(h, "pac")?.state).toBe("pending");
    h.claim("i2", { equipmentId: "heater", watts: 2200 });
    h.run(-2200, 30);
    expect(row(h, "pac")?.reasonWaiting).toBe("min-off-cooldown");
    // 2300 - 2200. Were pac allowed to reserve its 2000 W while cooling down,
    // this would read 2100 W: a load told to wait for a surplus nothing is
    // competing for.
    expect(row(h, "heater")?.shortfallW).toBe(100);
  });

  it("does not reserve headroom for a suspended claim either", () => {
    // Same mirror, other skip: a manual override suspends pump, whose pending
    // claim lingers behind it. `evaluate` skips it without spending, so heater
    // still sees the whole surplus.
    const h = makeHarness({ priority: ["pump", "heater"] });
    h.claim("i1", { equipmentId: "pump" });
    h.run(200, 30);
    h.order("pump", false, { kind: "manual", instanceId: undefined });
    h.claim("i2", { equipmentId: "heater", watts: 2200 });
    h.run(-2200, 30);
    expect(row(h, "pump")?.state).toBe("suspended");
    expect(row(h, "heater")?.shortfallW).toBe(100); // 2300 - 2200, pump reserved nothing
  });

  it("derives the need from a claim's own tolerance, not the profile's (#550)", () => {
    // A claim may override the tolerance and the arbiter gates on ITS figure;
    // taking the profile's would misstate both the Tolerates and Need columns.
    const h = makeHarness({
      profiles: { pump: { class: "deferrable", nominalPowerW: 600, minOnS: 0, minOffS: 0 } },
    });
    h.claim("i1", { equipmentId: "pump", watts: 600, toleratedImportW: 300 });
    h.run(-1000, 140);
    const r = row(h, "pump");
    expect(r?.state).toBe("granted");
    expect(r?.toleratedImportW).toBe(300);
    expect(r?.needW).toBe(400); // 600 + 100 - 300, the figure the pass gated on
  });

  it("publishes the engage margin so the roster can state its arithmetic", () => {
    const h = makeHarness({ settings: { "energy.arbiter.engageMarginW": "250" } });
    expect(h.arbiter.getPublicState().engageMarginW).toBe(250);
    expect(row(h, "pump")?.needW).toBe(850); // 600 + 250 - 0
  });
});

// ── #958 — a load running outside arbitration must be adoptable again ─────

describe("re-adopting a load running outside arbitration (#958)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-13T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a standing claim does NOT remove the protection", () => {
    // Deliberate: a recipe claiming through the whole solar day must not leave
    // a load somebody switched on unprotected for the day. The first version of
    // this fix skipped the detector while anything was claiming, and the
    // arbiter then granted the load and revoked it out from under the person on
    // the first deficit — the exact fight the detector exists to avoid.
    const h = makeHarness();
    h.feedState("pump", true); // started by hand, no grant, no recipe order
    h.claim("i1", { equipmentId: "pump" }); // a recipe asks for it
    h.feedMeter(-1000);
    h.run(-1000, 80); // past the confirm window
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("pump");
    expect(h.grantedEvents()).toHaveLength(0);
  });

  it("adopts the load back once the suspension has run its course", () => {
    // The user-visible outcome, and the whole point of #958: after ONE
    // suspension the load is arbitrable again, so a claim is granted and the
    // load stops running on grid import.
    const h = makeHarness();
    h.feedState("pump", true); // started by hand
    h.feedMeter(-1000);
    h.run(-1000, 80);
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("pump");

    h.run(-1000, 2 * 3600 + 120); // the TTL expires, pump still running
    h.claim("i1", { equipmentId: "pump" }); // the recipe asks again
    h.run(-1000, 200); // past the engage hold, no second suspension in the way
    expect(h.grantedEvents()).toHaveLength(1);
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "pump")?.state).toBe(
      "granted",
    );
  });

  it("says the load is running outside arbitration once it is no longer suspended", () => {
    // `unclaimedRunning` is fed by recipe ON orders only, so a load started by
    // hand had nothing saying so after its suspension lapsed: the surface
    // painted it "en attente" (or nothing) while it drew from the grid.
    const h = makeHarness();
    h.feedState("pump", true);
    h.feedMeter(-100);
    h.run(-100, 80);
    h.run(-100, 2 * 3600 + 120); // TTL expires
    h.run(-100, 120);
    const unclaimed = h.arbiter
      .getPublicState()
      .journal.filter((j) => j.kind === "unclaimed-run" && j.equipmentId === "pump");
    expect(unclaimed).toHaveLength(1);
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "pump")?.state).toBe(
      "unmanaged",
    );
  });

  it("a manual order does not earn a phantom wall-switch suspension on top", () => {
    // One button press used to cost four hours: `user-order` for the TTL, then
    // the detector adding `wall-switch-on` 61 s after it expired, on a pump
    // nobody had touched since.
    const h = makeHarness();
    h.feedState("pump", true);
    h.order("pump", true, { kind: "manual" });
    h.run(-100, 60);
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("pump");

    h.run(-100, 2 * 3600 + 120); // TTL expires
    h.run(-100, 300);
    const reasons = h.arbiter
      .getPublicState()
      .journal.filter((j) => j.kind === "suspended" && j.equipmentId === "pump")
      .map((j) => j.reason);
    expect(reasons).toEqual(["user-order"]);
  });

  it("suspends an unclaimed load once, not once a minute", () => {
    // The reference installation, 2026-09-13: the pool pump was started at the
    // wall at 10:38 and stayed on. Every expiry of the 2 h TTL was followed by
    // an identical suspension a minute later, so the load could never be
    // claimed back — every claim was denied `override-active`.
    const h = makeHarness();
    h.feedMeter(-100);
    h.feedState("pump", true);
    h.run(-100, 80);
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("pump");

    // The TTL expires (2 h by default) with the pump still running, untouched.
    h.run(-100, 2 * 3600 + 120);
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
    // …and the same standing state does not arm a second one.
    h.run(-100, 300);
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
  });

  it("re-arms on a genuine state change", () => {
    // The memory is about a standing state, not an amnesty: switch the load
    // off and on again at the wall and that is a new event.
    const h = makeHarness();
    h.feedMeter(-100);
    h.feedState("pump", true);
    h.run(-100, 80);
    h.run(-100, 2 * 3600 + 120); // TTL expires
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);

    h.feedState("pump", false);
    h.run(-100, 20);
    h.feedState("pump", true); // flipped on again
    h.run(-100, 80);
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("pump");
  });

  it("'resume control now' actually hands the load back", () => {
    // Journal of the incident: resumed at 11:32:26, suspended again at
    // 11:33:28 — 62 s later, every time. The button was inoperative for the one
    // situation it exists for.
    const h = makeHarness();
    h.feedMeter(-100);
    h.feedState("pump", true);
    h.run(-100, 80);
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("pump");

    expect(h.arbiter.resumeEquipment("pump")).toBe(true);
    h.run(-100, 300); // five minutes, well past the confirm window
    expect(h.arbiter.getPublicState().suspensions).toHaveLength(0);
  });

  it("still suspends a load nobody is claiming when it is switched on at the wall", () => {
    // The behaviour the detector exists for is untouched.
    const h = makeHarness();
    h.feedMeter(-100);
    h.feedState("heater", true);
    h.run(-100, 80);
    expect(h.arbiter.getPublicState().suspensions[0]?.equipmentId).toBe("heater");
  });
});

// ============================================================
// #1154 — a load handed back while it is still running, with no grant, is
// running outside arbitration. The ribbon (journal replay) said so from the
// `resumed{running:true}` entry; the roster (live set) said "au repos", and
// the OFF that ends the run was dropped, so the span never closed.
// ============================================================

describe("a load handed back while running reads unmanaged on both halves (#1154)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-07T18:46:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const row = (h: ReturnType<typeof makeHarness>, id: string) =>
    h.arbiter.getPublicState().loads.find((l) => l.equipmentId === id);
  const idleRow = (h: ReturnType<typeof makeHarness>, id: string) =>
    h.arbiter.getPublicState().idle.find((l) => l.equipmentId === id);
  /** The ribbon's last cell, once the current quarter is complete. */
  const lastCell = (h: ReturnType<typeof makeHarness>, id: string) => {
    vi.advanceTimersByTime(15 * 60_000);
    return h.arbiter
      .getTimeline(Date.now(), 6)
      .loads.find((l) => l.equipmentId === id)
      ?.quarters.at(-1);
  };
  const kinds = (h: ReturnType<typeof makeHarness>, id: string) =>
    h.arbiter
      .getPublicState()
      .journal.filter((j) => j.equipmentId === id)
      .map((j) => j.kind)
      .reverse();

  /** The production PAC: switched on by hand, suspended, TTL expires while it runs. */
  const suspendedRunningPac = () => {
    const h = makeHarness({ settings: { "energy.arbiter.overrideTtlS": "60" } });
    h.feedMeter(-100);
    h.feedState("pac", true);
    h.order("pac", true, { kind: "manual" });
    expect(row(h, "pac")?.state).toBe("suspended");
    return h;
  };

  it("a TTL expiry with the comfort load still running reads unmanaged in the roster and the ribbon", () => {
    const h = suspendedRunningPac();
    h.run(-100, 80); // past the TTL
    const resumed = h.arbiter.getPublicState().journal.find((j) => j.kind === "resumed");
    expect(resumed?.reason).toBe("override-expired");
    expect(resumed?.running).toBe(true);
    expect(row(h, "pac")?.state).toBe("unmanaged");
    expect(idleRow(h, "pac")?.runningUnmanaged).toBe(true);
    expect(lastCell(h, "pac")).toBe("unmanaged");
    expect(row(h, "pac")?.state).toBe("unmanaged");
  });

  it("the run then ends on the load's own OFF report, on both halves", () => {
    const h = suspendedRunningPac();
    h.run(-100, 80);
    h.feedState("pac", false); // the thermostat stops it
    expect(kinds(h, "pac")).toContain("unclaimed-run-ended");
    expect(row(h, "pac")?.state).toBe("idle");
    expect(idleRow(h, "pac")?.runningUnmanaged).toBe(false);
    expect(lastCell(h, "pac")).toBe("idle");
  });

  it("a manual resume of a running load reads unmanaged, and journals the run once", () => {
    const h = makeHarness();
    h.feedMeter(-100);
    h.feedState("pac", true);
    h.order("pac", true, { kind: "manual" });
    expect(h.arbiter.resumeEquipment("pac")).toBe(true);
    expect(row(h, "pac")?.state).toBe("unmanaged");
    h.run(-100, 300);
    expect(kinds(h, "pac").filter((k) => k === "unclaimed-run")).toHaveLength(1);
    expect(lastCell(h, "pac")).toBe("unmanaged");
    h.feedState("pac", false);
    expect(row(h, "pac")?.state).toBe("idle");
  });

  it("a load handed back while off is not adopted", () => {
    const h = makeHarness();
    h.feedMeter(-100);
    h.feedState("pac", false);
    h.order("pac", false, { kind: "manual" });
    h.arbiter.resumeEquipment("pac");
    expect(row(h, "pac")?.state).toBe("idle");
    expect(kinds(h, "pac")).not.toContain("unclaimed-run");
  });

  it("a restart after a running hand-back reopens the run, and its OFF closes it", () => {
    // The production journal: no `unclaimed-run` row, only the hand-back.
    const dec = (kind: ArbiterDecisionKind, atIso: string, running: boolean): ArbiterDecision => ({
      kind,
      equipmentId: "pac",
      equipmentName: "PAC",
      atIso,
      reason: kind === "resumed" ? "override-expired" : "user-order",
      running,
    });
    const h = makeHarness({
      journal: [
        dec("suspended", "2026-11-07T16:46:29.000Z", true),
        dec("resumed", "2026-11-07T18:40:00.000Z", true),
      ],
    });
    expect(h.journalRows).toHaveLength(2); // rehydration journals nothing
    expect(row(h, "pac")?.state).toBe("unmanaged");

    h.feedState("pac", false);
    expect(h.journalRows.at(-1)?.kind).toBe("unclaimed-run-ended");
    expect(row(h, "pac")?.state).toBe("idle");
    expect(lastCell(h, "pac")).toBe("idle");
  });

  it("the run's power samples teach the learner, as any unclaimed run does (accepted side effect)", () => {
    const h = suspendedRunningPac();
    h.run(-100, 80);
    for (const w of [700, 720, 720, 740, 300]) h.feedLoadPower("pac", w); // 300 < 25 % floor
    h.feedState("pac", false);
    expect(h.learnedCalls).toEqual([{ id: "pac", watts: 720, runs: 1 }]);
  });
});

// ============================================================
// Spec 197 — the history window reaches now (DV-03), and a claim
// waiting through a dormant night reads at rest (FR-E5.4).
// ============================================================

describe("arbiter history: the live window and the night (spec 197)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Day from 07:00 to 17:00 UTC, the way the fake sun draws it. */
  const sunAt = (at: number) => {
    const h = new Date(at).getUTCHours();
    return h >= 7 && h < 17;
  };

  it("draws the quarter under way and every sample up to now (DV-03)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00Z"));
    const h = makeHarness();
    h.run(200, 6 * 60); // importing, 10:00 → 10:06
    h.claim("i1", { equipmentId: "heater", watts: 2200 }); // waits from 10:06
    h.run(200, 60); // 10:07

    const tl = h.arbiter.getTimeline(Date.now(), 6);
    // Rounded up: the window ends after now, not at the last completed quarter.
    expect(tl.windowEndIso).toBe("2026-08-12T10:15:00.000Z");
    expect(tl.loads.find((l) => l.equipmentId === "heater")?.quarters.at(-1)).toBe("pending");
    // The 10:05 sample is in; rounded down, the window stopped at 10:00.
    const last = tl.surplus.at(-1);
    expect(last && Date.parse(last.atIso)).toBeGreaterThanOrEqual(
      Date.parse("2026-08-12T10:05:00Z"),
    );
  });

  it("keeps the pages tiling: a page ends where the next one starts", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:07:00Z"));
    const h = makeHarness();
    const live = h.arbiter.getTimeline(Date.now(), 6);
    const page1 = h.arbiter.getTimeline(Date.now() - 6 * 3_600_000, 6);
    expect(page1.windowEndIso).toBe(live.windowStartIso);
  });

  it("reports a claim waiting through the dormant night as idle, and pending once the sun is up", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T05:00:00Z"));
    const h = makeHarness({ daylight: false, sunAt });
    h.claim("i1", { equipmentId: "heater", watts: 2200 }); // waits from 05:00
    h.run(200, 3 * 3600); // importing until 08:00

    const tl = h.arbiter.getTimeline(Date.now(), 6); // 02:15 → 08:15
    const start = Date.parse(tl.windowStartIso);
    const cell = (iso: string) =>
      tl.loads.find((l) => l.equipmentId === "heater")?.quarters[
        (Date.parse(iso) - start) / (15 * 60_000)
      ];
    expect(cell("2026-08-12T05:30:00Z")).toBe("idle"); // night, nothing to wait for
    expect(cell("2026-08-12T06:45:00Z")).toBe("idle");
    expect(cell("2026-08-12T07:15:00Z")).toBe("pending"); // day: genuinely waiting
    // The journal is untouched: the claim did journal its wait at 05:00.
    expect(tl.journal.some((d) => d.kind === "waiting" && d.equipmentId === "heater")).toBe(true);
  });

  it("leaves the quarter under way to the live dormant flag, not to the samples", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T05:02:00Z"));
    const h = makeHarness({ daylight: false, sunAt });
    h.claim("i1", { equipmentId: "heater", watts: 2200 });
    // A battery exports 800 W at night: the arbiter is NOT dormant, the pill
    // says « En attente ». Samples land at :02, :07 … :27, :32: stop at 05:31,
    // one minute into a quarter that holds no sample yet.
    h.run(-800, 29 * 60);
    expect(h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")?.state).toBe(
      "pending",
    );
    const tl = h.arbiter.getTimeline(Date.now(), 6);
    expect(tl.loads.find((l) => l.equipmentId === "heater")?.quarters.at(-1)).toBe("pending");
  });

  it("keeps a night quarter pending when a battery exports in it (not dormant)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T05:00:00Z"));
    const h = makeHarness({ daylight: false, sunAt });
    h.claim("i1", { equipmentId: "heater", watts: 2200 });
    h.run(-800, 30 * 60); // exporting 800 W at night: too little for 2.2 kW

    const tl = h.arbiter.getTimeline(Date.now(), 6);
    const heater = tl.loads.find((l) => l.equipmentId === "heater");
    const start = Date.parse(tl.windowStartIso);
    const q = (Date.parse("2026-08-12T05:15:00Z") - start) / (15 * 60_000);
    expect(heater?.quarters[q]).toBe("pending");
  });
});
