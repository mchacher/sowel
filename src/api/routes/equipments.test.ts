import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Fastify from "fastify";
import { createLogger } from "../../core/logger.js";
import { registerEquipmentRoutes } from "./equipments.js";
import { PRIVATE_VALUE } from "../../shared/private-values.js";
import { installValidationErrorHandler, validationAjvOptions } from "../error-handler.js";

// The ?type / ?role filter is the only logic worth exercising at the route
// layer; the rest of the equipment surface is covered by manager-level
// tests. A mocked EquipmentManager keeps this test fast and isolated.
interface FixtureEq {
  id: string;
  name: string;
  type: string;
  status?: string;
  dataBindings?: Array<{
    alias?: string;
    category?: string;
    type?: string;
    value?: unknown;
    lastUpdated?: string | null;
    deviceOffline?: true;
    contradicted?: true;
  }>;
}
function makeManager(fixture: FixtureEq[]) {
  return {
    getAllWithDetails: () => fixture,
    getByIdWithDetails: () => null,
    // The rest of the EquipmentManager interface is unused by the
    // routes we exercise here; we cast through `unknown` so the mock
    // does not have to enumerate every signature.
  } as unknown as Parameters<typeof registerEquipmentRoutes>[1]["equipmentManager"];
}

describe("GET /api/v1/equipments — ?type / ?role filter", () => {
  let app: ReturnType<typeof Fastify>;

  const power = [{ alias: "power", category: "power", type: "number" }];
  const energyCh = [{ alias: "energy", category: "energy", type: "number" }];
  const state = [{ alias: "state", category: "on_off_state", type: "boolean" }];
  const booleanPower = [{ alias: "power", category: "power", type: "boolean" }];
  const fixture: FixtureEq[] = [
    { id: "1", name: "Lampe", type: "light_onoff", dataBindings: [] },
    { id: "2", name: "Cuisine", type: "energy_meter", dataBindings: [] },
    { id: "3", name: "Salon", type: "energy_meter", dataBindings: [] },
    { id: "4", name: "Compteur", type: "main_energy_meter", dataBindings: power }, // house total, never a submeter
    { id: "5", name: "Chauffe-eau", type: "water_heater", dataBindings: power }, // metering relay (#521) → submeter
    { id: "6", name: "Prise", type: "switch", dataBindings: power }, // metering plug (spec 129) → submeter
    { id: "7", name: "Relais", type: "switch", dataBindings: state }, // bare relay → not a submeter
    { id: "8", name: "Clim", type: "thermostat", dataBindings: power }, // #523 metered load → submeter
    { id: "9", name: "Clim ecran", type: "thermostat", dataBindings: booleanPower }, // boolean gate → NOT
    { id: "10", name: "TV", type: "media_player", dataBindings: booleanPower }, // boolean gate → NOT
    { id: "11", name: "Solaire", type: "solar_panel", dataBindings: power }, // production, never a submeter
    { id: "12", name: "Seche-linge", type: "appliance", dataBindings: energyCh }, // #523 metered load → submeter
  ];

  beforeEach(async () => {
    app = Fastify({ logger: false });
    registerEquipmentRoutes(app, {
      equipmentManager: makeManager(fixture),
      logger: createLogger("silent").logger,
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("returns all equipments when ?type is omitted", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/equipments" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveLength(12);
  });

  it("narrows the result set to a single type for a non-meter ?type", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/equipments?type=light_onoff" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as FixtureEq[];
    expect(body.map((e) => e.id)).toEqual(["1"]);
  });

  it("?role=submeter returns numeric-metered loads except house/production, ordered clamps-first (#523/#590)", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/equipments?role=submeter" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as FixtureEq[];
    // energy_meters (2,3) → metering relays (5 water_heater, 6 switch) → other
    // metered load (8 thermostat #523), each group by name.
    // NOT: main_energy_meter (4), solar_panel (11), bare relay (7), no-channel
    // light (1), boolean-`power` loads (9 thermostat, 10 media_player), or
    // 12 appliance — it enrols as a submeter via its cumulative `energy` channel
    // (#523) but carries NO numeric `power`, so it has no live segment and is
    // dropped from this live-power feed (#590; see the dedicated block below).
    // Deterministic order so the display's 8-slot cap keeps clamps first.
    expect(body.map((e) => e.id)).toEqual(["2", "3", "5", "6", "8"]);
  });

  it("?type=energy_meter is honoured as the submeter role for the legacy display client, same ordered set (#224/#523/#590)", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/equipments?type=energy_meter" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as FixtureEq[];
    expect(body.map((e) => e.id)).toEqual(["2", "3", "5", "6", "8"]);
  });

  it("takes several types, comma separated, in the usual order (spec 274)", async () => {
    const ids = async (type: string) =>
      (
        (
          await app.inject({ method: "GET", url: `/api/v1/equipments?type=${type}` })
        ).json() as FixtureEq[]
      ).map((e) => e.id);
    expect(await ids("solar_panel,main_energy_meter")).toEqual(["4", "11"]);
    expect(await ids("solar_panel,,nope,%20main_energy_meter")).toEqual(["4", "11"]);
    expect(await ids("nope,nothing")).toEqual([]);
    expect(await ids("solar_panel&type=main_energy_meter")).toEqual(["4", "11"]);
    // In a list, `energy_meter` is the type itself and not the submeter feed.
    expect(await ids("energy_meter,solar_panel")).toEqual(["2", "3", "11"]);
  });

  it("returns an empty list for an unknown type (pass-through, no 400)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/equipments?type=does_not_exist",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });
});

// The submeter feed is the energy display's live-power breakdown source. A load
// that enrols as a submeter only through a cumulative `energy` (Wh) channel — a
// SmartThings appliance whose sole `power` binding is a boolean on/off state —
// has no live watts and used to surface as a "pas de mesure" row on the display
// (#590). The web UI already drops such rows (#560); this pins the same rule on
// the API path that the (unflashed) display consumes.
describe("GET /api/v1/equipments — submeter live-power filter (#590)", () => {
  let app: ReturnType<typeof Fastify>;

  const energyOnly = [{ alias: "energy", category: "energy", type: "number" }];
  const numericPower = [{ alias: "power", category: "power", type: "number" }];
  const booleanPower = [{ alias: "power", category: "power", type: "boolean" }];

  const fixture: FixtureEq[] = [
    // Declared clamp with no reading yet (#527) — kept (renders pending).
    { id: "clamp", name: "AAA Clamp", type: "energy_meter", status: "online", dataBindings: [] },
    // Real clamp reporting watts — kept.
    {
      id: "live",
      name: "BBB Live",
      type: "energy_meter",
      status: "online",
      dataBindings: numericPower,
    },
    // Appliance reporting real watts — kept (has a live segment).
    {
      id: "wattbox",
      name: "Wattbox",
      type: "appliance",
      status: "online",
      dataBindings: numericPower,
    },
    // Energy-only appliance, ONLINE — dropped: enrols via `energy`, no live watts.
    {
      id: "washer-on",
      name: "Washer On",
      type: "appliance",
      status: "online",
      dataBindings: energyOnly,
    },
    // Same appliance but OFFLINE — kept: an offline legend row is meaningful.
    {
      id: "washer-off",
      name: "Washer Off",
      type: "appliance",
      status: "offline",
      dataBindings: energyOnly,
    },
    // Appliance whose only `power` binding is a boolean on/off state (the exact
    // SmartThings shape) with an `energy` channel — dropped when online.
    {
      id: "smartthings",
      name: "Lave-linge",
      type: "appliance",
      status: "online",
      dataBindings: [...booleanPower, ...energyOnly],
    },
  ];

  beforeEach(async () => {
    app = Fastify({ logger: false });
    registerEquipmentRoutes(app, {
      equipmentManager: makeManager(fixture),
      logger: createLogger("silent").logger,
    });
    await app.ready();
  });

  afterEach(async () => await app.close());

  it("keeps live-power submeters, offline rows and declared meters; drops online energy-only loads", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/equipments?type=energy_meter" });
    expect(res.statusCode).toBe(200);
    const ids = (res.json() as FixtureEq[]).map((e) => e.id);
    // Kept: declared clamp, live clamp, watt appliance, offline washer.
    expect(ids).toContain("clamp");
    expect(ids).toContain("live");
    expect(ids).toContain("wattbox");
    expect(ids).toContain("washer-off");
    // Dropped: online energy-only appliance and the boolean-`power` SmartThings load.
    expect(ids).not.toContain("washer-on");
    expect(ids).not.toContain("smartthings");
  });

  it("?role=submeter applies the same live-power filter", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/equipments?role=submeter" });
    const ids = (res.json() as FixtureEq[]).map((e) => e.id);
    expect(ids).not.toContain("smartthings");
    expect(ids).not.toContain("washer-on");
    expect(ids).toContain("washer-off");
  });
});

// ─── Input-validation characterization (issue #452) ─────────────────────────
// These pin the CURRENT accept/reject behaviour and 400 error-body shape of the
// hand-rolled checks in POST/PUT, so a later move to schema validation can be
// proven equivalent. If a conversion changes any of these, it is a deliberate
// decision, not an accident.

function makeMutableManager() {
  const created = { id: "new-eq", name: "x", type: "light_onoff", zoneId: "z1", enabled: true };
  return {
    create: () => created,
    createWithAutoBindings: () => created,
    update: () => ({ ...created, id: "eq-1" }),
    getById: () => null,
  } as unknown as Parameters<typeof registerEquipmentRoutes>[1]["equipmentManager"];
}

describe("POST /api/v1/equipments — input validation (characterization)", () => {
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, {
      equipmentManager: makeMutableManager(),
      logger: createLogger("silent").logger,
    });
    await app.ready();
  });
  afterEach(async () => await app.close());

  const post = (body: unknown) =>
    app.inject({ method: "POST", url: "/api/v1/equipments", payload: body });

  const base = { name: "Salon", type: "light_onoff", zoneId: "z1" };

  it("400 with { error: 'Name is required' } when name is missing or blank", async () => {
    for (const name of [undefined, "", "   "]) {
      const res = await post({ ...base, name });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: expect.any(String) });
    }
  });

  it("400 when name exceeds 100 characters", async () => {
    const res = await post({ ...base, name: "a".repeat(101) });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("400 { error: 'Type is required' } when type is missing", async () => {
    const res = await post({ name: "Salon", zoneId: "z1" });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("400 { error: 'Zone ID is required' } when zoneId is missing", async () => {
    const res = await post({ name: "Salon", type: "light_onoff" });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("400 when description exceeds 500 characters", async () => {
    const res = await post({ ...base, description: "a".repeat(501) });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("201 for a valid body", async () => {
    const res = await post(base);
    expect(res.statusCode).toBe(201);
  });

  it("currently ACCEPTS and ignores an unknown extra field (schema must strip, not reject)", async () => {
    const res = await post({ ...base, bogus: "surprise" });
    expect(res.statusCode).toBe(201);
  });

  it("accepts a null description (create with no description)", async () => {
    const res = await post({ ...base, description: null });
    expect(res.statusCode).toBe(201);
  });
});

describe("PUT /api/v1/equipments/:id — input validation (characterization)", () => {
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, {
      equipmentManager: makeMutableManager(),
      logger: createLogger("silent").logger,
    });
    await app.ready();
  });
  afterEach(async () => await app.close());

  const put = (body: unknown) =>
    app.inject({ method: "PUT", url: "/api/v1/equipments/eq-1", payload: body });

  it("400 { error: 'Name cannot be empty' } when name is present but blank", async () => {
    const res = await put({ name: "  " });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("400 when name exceeds 100 characters", async () => {
    const res = await put({ name: "a".repeat(101) });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("400 when description exceeds 500 characters", async () => {
    const res = await put({ description: "a".repeat(501) });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("400 when energyProfile.class is neither comfort nor deferrable", async () => {
    const res = await put({
      energyProfile: { class: "nope", nominalPowerW: 1000, minOnS: 0, minOffS: 0 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("400 when energyProfile.nominalPowerW is out of the 1-30000 range", async () => {
    const res = await put({
      energyProfile: { class: "comfort", nominalPowerW: 0, minOnS: 0, minOffS: 0 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("400 when energyProfile min-on/min-off is negative", async () => {
    const res = await put({
      energyProfile: { class: "comfort", nominalPowerW: 1000, minOnS: -1, minOffS: 0 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("200 for a valid partial update", async () => {
    const res = await put({ name: "Renamed" });
    expect(res.statusCode).toBe(200);
  });

  it("accepts a boolean invertDirection (#614)", async () => {
    expect((await put({ invertDirection: true })).statusCode).toBe(200);
    expect((await put({ invertDirection: false })).statusCode).toBe(200);
  });

  it("400 when invertDirection is not a boolean (strict types, no coercion)", async () => {
    const res = await put({ invertDirection: "yes" });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("accepts a valid energyProfile, and accepts null energyProfile (pass-through)", async () => {
    const ok = await put({
      energyProfile: { class: "comfort", nominalPowerW: 1500, minOnS: 0, minOffS: 60 },
    });
    expect(ok.statusCode).toBe(200);
    expect((await put({ energyProfile: null })).statusCode).toBe(200);
  });

  it("keeps releaseDelayS when saving a profile (#631)", async () => {
    let saved: unknown;
    const local = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(local);
    const manager = makeMutableManager() as unknown as Record<string, unknown>;
    manager.update = (_id: string, input: { energyProfile?: unknown }) => {
      saved = input.energyProfile;
      return { id: "eq-1", name: "x", type: "water_heater", zoneId: "z1", enabled: true };
    };
    registerEquipmentRoutes(local, {
      equipmentManager: manager as unknown as Parameters<
        typeof registerEquipmentRoutes
      >[1]["equipmentManager"],
      logger: createLogger("silent").logger,
    });
    await local.ready();
    const res = await local.inject({
      method: "PUT",
      url: "/api/v1/equipments/eq-1",
      payload: {
        energyProfile: {
          class: "deferrable",
          nominalPowerW: 1800,
          minOnS: 600,
          minOffS: 300,
          releaseDelayS: 1800.4,
        },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(saved).toMatchObject({ releaseDelayS: 1800 });
    expect(
      (
        await local.inject({
          method: "PUT",
          url: "/api/v1/equipments/eq-1",
          payload: {
            energyProfile: {
              class: "deferrable",
              nominalPowerW: 1800,
              minOnS: 0,
              minOffS: 0,
              releaseDelayS: -5,
            },
          },
        })
      ).statusCode,
    ).toBe(400);
    await local.close();
  });

  it("rejects a stringified number for nominalPowerW (strict types, no coercion)", async () => {
    const res = await put({
      energyProfile: { class: "comfort", nominalPowerW: "1000", minOnS: 0, minOffS: 0 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("accepts and ignores an unknown extra field on update", async () => {
    const res = await put({ name: "Renamed", bogus: "x" });
    expect(res.statusCode).toBe(200);
  });
});

describe("POST /api/v1/equipments/:id/(data|order)-bindings — validation", () => {
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    const manager = {
      getAllWithDetails: () => [],
      addDataBinding: () => ({ id: "db-1" }),
      addOrderBinding: () => ({ id: "ob-1" }),
      setDataBindingCategory: setCategory,
    } as unknown as Parameters<typeof registerEquipmentRoutes>[1]["equipmentManager"];
    registerEquipmentRoutes(app, {
      equipmentManager: manager,
      logger: createLogger("silent").logger,
    });
    await app.ready();
  });
  afterEach(async () => await app.close());

  const setCategory = vi.fn();
  const dataUrl = "/api/v1/equipments/eq-1/data-bindings";
  const orderUrl = "/api/v1/equipments/eq-1/order-bindings";
  const post = (url: string, body: unknown) => app.inject({ method: "POST", url, payload: body });

  it("data-bindings: 400 { error } when deviceDataId or alias is missing/blank", async () => {
    // old: `!deviceDataId` (bare) + `!alias?.trim()` (rejects whitespace)
    for (const body of [
      { alias: "temp" },
      { deviceDataId: "d-1" },
      { deviceDataId: "d-1", alias: "   " },
    ]) {
      const res = await post(dataUrl, body);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: expect.any(String) });
    }
  });

  it("data-bindings: 201 for a valid body", async () => {
    const res = await post(dataUrl, { deviceDataId: "d-1", alias: "temp" });
    expect(res.statusCode).toBe(201);
  });

  it("data-bindings PATCH: 204 for a category or null, 400 without one (spec 245)", async () => {
    const patch = (payload: unknown) =>
      app.inject({ method: "PATCH", url: `${dataUrl}/db-1`, payload: payload as object });
    expect((await patch({ category: "temperature_other" })).statusCode).toBe(204);
    expect((await patch({ category: null })).statusCode).toBe(204);
    expect(setCategory.mock.calls).toEqual([
      ["eq-1", "db-1", "temperature_other"],
      ["eq-1", "db-1", null],
    ]);
    expect((await patch({})).statusCode).toBe(400);
  });

  it("order-bindings: 400 when deviceOrderId or alias is missing/blank", async () => {
    for (const body of [
      { alias: "on" },
      { deviceOrderId: "o-1" },
      { deviceOrderId: "o-1", alias: "  " },
    ]) {
      const res = await post(orderUrl, body);
      expect(res.statusCode).toBe(400);
    }
  });

  it("order-bindings: 201 for a valid body", async () => {
    const res = await post(orderUrl, { deviceOrderId: "o-1", alias: "on" });
    expect(res.statusCode).toBe(201);
  });
});

/**
 * The route-to-manager seam for the solar declaration (spec 160, FR9).
 *
 * Every layer of this path passed its own tests while the feature was dead: the
 * body schema bounded the angles, the validator named the bad plane, the manager
 * persisted whatever it was handed. The handler simply never handed it over, so
 * a declaration returned 200 and vanished. Only a test that reads what `update`
 * actually receives can see that.
 */
describe("PUT /api/v1/equipments/:id — solar profile (spec 160)", () => {
  let app: ReturnType<typeof Fastify>;
  let received: Record<string, unknown> | null;

  const validProfile = { planes: [{ tiltDeg: 35, azimuthDeg: 180, peakWc: 4000 }] };

  beforeEach(async () => {
    received = null;
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, {
      equipmentManager: {
        getById: () => ({ id: "eq-1" }),
        update: (_id: string, input: Record<string, unknown>) => {
          received = input;
          return { id: "eq-1", solarProfile: input.solarProfile };
        },
      } as unknown as Parameters<typeof registerEquipmentRoutes>[1]["equipmentManager"],
      logger: createLogger("silent").logger,
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const put = (payload: unknown) =>
    app.inject({ method: "PUT", url: "/api/v1/equipments/eq-1", payload });

  it("forwards the declared profile to the manager", async () => {
    const res = await put({ solarProfile: validProfile });
    expect(res.statusCode).toBe(200);
    // The assertion that was missing: not that the call succeeded, but that the
    // profile survived the handler.
    expect(received?.solarProfile).toEqual(validProfile);
  });

  it("forwards an explicit null, so a declaration can be withdrawn", async () => {
    const res = await put({ solarProfile: null });
    expect(res.statusCode).toBe(200);
    expect(received).toHaveProperty("solarProfile", null);
  });

  it("leaves the profile untouched when the body does not mention it", async () => {
    const res = await put({ name: "Shelly Solar" });
    expect(res.statusCode).toBe(200);
    // undefined, not null: the manager keeps the stored value on undefined and
    // clears it on null, so the two must not be conflated here.
    expect(received?.solarProfile).toBeUndefined();
  });

  it("forwards the declared change date (spec 161)", async () => {
    const withSince = { planes: validProfile.planes, since: "2026-08-04" };
    const res = await put({ solarProfile: withSince });
    expect(res.statusCode).toBe(200);
    // The one thing only the household knows: without it a backfill fits across
    // a capacity change and the gain describes neither array.
    expect(received?.solarProfile).toEqual(withSince);
  });

  it("refuses an out-of-range angle before reaching the manager", async () => {
    const res = await put({
      solarProfile: { planes: [{ tiltDeg: 120, azimuthDeg: 180, peakWc: 4000 }] },
    });
    expect(res.statusCode).toBe(400);
    expect(received).toBeNull();
  });
});

describe("PUT /api/v1/equipments/:id — nested submeters (spec 173)", () => {
  let app: ReturnType<typeof Fastify>;
  let received: Record<string, unknown> | null;

  // gite ⊃ ce, and a house total that must never be anyone's parent.
  const graph = [
    { id: "gite", name: "ConsommationGite", type: "energy_meter", meteringParentId: null },
    { id: "ce", name: "ConsommationChauffeEau", type: "energy_meter", meteringParentId: "gite" },
    { id: "edf", name: "EDF", type: "main_energy_meter", meteringParentId: null },
    { id: "plaque", name: "ConsommationPlaqueGite", type: "energy_meter", meteringParentId: null },
    { id: "lampe", name: "Lampe", type: "light_onoff", meteringParentId: null },
  ];

  beforeEach(async () => {
    received = null;
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, {
      equipmentManager: {
        getById: (id: string) => graph.find((e) => e.id === id) ?? null,
        // Eligibility asks the enrolment rule, which needs the bindings.
        getByIdWithDetails: (id: string) => {
          const eq = graph.find((e) => e.id === id);
          if (!eq) return null;
          return {
            ...eq,
            dataBindings:
              eq.type === "light_onoff"
                ? [{ alias: "state", category: "on_off_state", type: "boolean" }]
                : [{ alias: "power", category: "power", type: "number" }],
          };
        },
        getAll: () => graph,
        update: (_id: string, input: Record<string, unknown>) => {
          received = input;
          return { id: _id, meteringParentId: input.meteringParentId };
        },
      } as unknown as Parameters<typeof registerEquipmentRoutes>[1]["equipmentManager"],
      logger: createLogger("silent").logger,
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const put = (id: string, payload: unknown) =>
    app.inject({ method: "PUT", url: `/api/v1/equipments/${id}`, payload });

  it("forwards an honest declaration", async () => {
    const res = await put("plaque", { meteringParentId: "gite" });
    expect(res.statusCode).toBe(200);
    expect(received?.meteringParentId).toBe("gite");
  });

  it("forwards an explicit null, so a declaration can be withdrawn", async () => {
    const res = await put("ce", { meteringParentId: null });
    expect(res.statusCode).toBe(200);
    expect(received).toHaveProperty("meteringParentId", null);
  });

  it("leaves it untouched when the body does not mention it", async () => {
    const res = await put("ce", { name: "CE" });
    expect(res.statusCode).toBe(200);
    // undefined ≠ null: the manager keeps the stored value on undefined.
    expect(received?.meteringParentId).toBeUndefined();
  });

  it("answers 404 for a parent that does not exist", async () => {
    const res = await put("plaque", { meteringParentId: "ghost" });
    expect(res.statusCode).toBe(404);
    expect(received).toBeNull();
  });

  it("refuses an equipment metered by itself", async () => {
    const res = await put("gite", { meteringParentId: "gite" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("MeteringParentSelf");
    expect(received).toBeNull();
  });

  it("refuses a loop the pair alone does not reveal", async () => {
    // ce is already inside gite; putting gite inside ce closes the loop.
    const res = await put("gite", { meteringParentId: "ce" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("MeteringParentCycle");
    expect(received).toBeNull();
  });

  it("refuses the house total as a parent", async () => {
    // Everything is inside the house total already; subtracting from it would
    // wreck the residual it defines.
    const res = await put("gite", { meteringParentId: "edf" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("MeteringParentNotSubmeter");
    expect(received).toBeNull();
  });

  it("refuses a parent that measures no consumption at all", async () => {
    // Not a house total, so the blocklist lets it through; it is not a meter
    // either, and the declaration would sit there doing nothing (#873 review).
    const res = await put("plaque", { meteringParentId: "lampe" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("MeteringParentNotSubmeter");
  });
});

describe("PUT /api/v1/equipments/:id — separate supply (spec 179)", () => {
  let app: ReturnType<typeof Fastify>;
  let received: Record<string, unknown> | null;

  // An EV clamp on a second supply, a normal clamp with a nested child, the
  // house total, production.
  const graph = [
    { id: "ve", name: "ConsommationVE", type: "energy_meter", separateSupply: true },
    { id: "gite", name: "ConsommationGite", type: "energy_meter", separateSupply: false },
    {
      id: "ce",
      name: "ConsommationChauffeEau",
      type: "energy_meter",
      separateSupply: false,
      meteringParentId: "gite",
    },
    { id: "edf", name: "EDF", type: "main_energy_meter", separateSupply: false },
    { id: "pv", name: "Solaire", type: "energy_production_meter", separateSupply: false },
    // Spec 195 — a pool clamp with a panel wired behind it.
    {
      id: "piscine",
      name: "Piscine",
      type: "energy_meter",
      separateSupply: false,
      localProduction: true,
    },
    // A meter with its own energy counter: Sowel does not integrate it.
    {
      id: "linky-annexe",
      name: "Annexe",
      type: "energy_meter",
      separateSupply: false,
      bindings: [
        { alias: "power", category: "power", type: "number" },
        { alias: "energy", category: "energy", type: "number" },
      ],
    },
  ];

  beforeEach(async () => {
    received = null;
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, {
      equipmentManager: {
        getById: (id: string) => graph.find((e) => e.id === id) ?? null,
        getByIdWithDetails: (id: string) => {
          const eq = graph.find((e) => e.id === id);
          if (!eq) return null;
          return {
            ...eq,
            dataBindings:
              "bindings" in eq
                ? eq.bindings
                : [{ alias: "power", category: "power", type: "number" }],
          };
        },
        getAll: () => graph,
        update: (_id: string, input: Record<string, unknown>) => {
          received = input;
          return { id: _id, separateSupply: input.separateSupply };
        },
      } as unknown as Parameters<typeof registerEquipmentRoutes>[1]["equipmentManager"],
      logger: createLogger("silent").logger,
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const put = (id: string, payload: unknown) =>
    app.inject({ method: "PUT", url: `/api/v1/equipments/${id}`, payload });

  it("forwards the declaration, and its withdrawal", async () => {
    expect((await put("gite", { separateSupply: true })).statusCode).toBe(200);
    expect(received?.separateSupply).toBe(true);
    expect((await put("ve", { separateSupply: false })).statusCode).toBe(200);
    expect(received?.separateSupply).toBe(false);
  });

  it("forwards a charger's usual vehicle and its clearing (spec 193)", async () => {
    expect((await put("gite", { usualVehicleId: "car-1" })).statusCode).toBe(200);
    expect(received?.usualVehicleId).toBe("car-1");
    expect((await put("gite", { usualVehicleId: null })).statusCode).toBe(200);
    expect(received?.usualVehicleId).toBeNull();
    expect((await put("gite", { usualVehicleId: "" })).statusCode).toBe(400);
  });

  it("leaves it untouched when the body does not mention it", async () => {
    const res = await put("gite", { name: "Gite" });
    expect(res.statusCode).toBe(200);
    // undefined ≠ false: the manager keeps the stored value on undefined.
    expect(received?.separateSupply).toBeUndefined();
  });

  it("refuses it on the house total and on a production meter", async () => {
    // The reference and the production surfaces are what the reconciliation is
    // FOR — the reference cannot be outside itself.
    for (const id of ["edf", "pv"]) {
      const res = await put(id, { separateSupply: true });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("SeparateSupplyNotApplicable");
    }
    expect(received).toBeNull();
  });

  it("refuses a separate-supply meter as a metering parent", async () => {
    // "Already counted by it" cannot be true of anything the partition renders.
    const res = await put("gite", { meteringParentId: "ve" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("MeteringParentSeparateSupply");
    expect(received).toBeNull();
  });

  it("keeps containment declarations when the flag lands on them (FR-5)", async () => {
    // A parent with a child, and a child with a parent: the flag is accepted
    // and the declarations are NOT touched — undefined in the forwarded update
    // means "keep what is stored", and clearing the flag later restores the
    // spec 173 arithmetic untouched.
    for (const id of ["gite", "ce"]) {
      const res = await put(id, { separateSupply: true });
      expect(res.statusCode).toBe(200);
      expect(received?.separateSupply).toBe(true);
      expect(received?.meteringParentId).toBeUndefined();
    }
  });

  it("refuses retyping an already-flagged meter into the house total", async () => {
    // FR-4 on the RESULTING state: without this, {type: "main_energy_meter"}
    // on ve reaches the forbidden pair without ever writing the flag, and
    // retyping back later silently resurrects it.
    const res = await put("ve", { type: "main_energy_meter" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("SeparateSupplyNotApplicable");
    expect(received).toBeNull();
    // Clearing the flag in the same request makes the retype honest again.
    const ok = await put("ve", { type: "main_energy_meter", separateSupply: false });
    expect(ok.statusCode).toBe(200);
  });

  // ── Spec 195 — local production ──
  it("forwards the local-production flag, and its withdrawal", async () => {
    expect((await put("gite", { localProduction: true })).statusCode).toBe(200);
    expect(received?.localProduction).toBe(true);
    expect((await put("piscine", { localProduction: false })).statusCode).toBe(200);
    expect(received?.localProduction).toBe(false);
  });

  it("refuses local production on the house total and on a production meter", async () => {
    // Their power is already the reference or the production: counting it
    // again as local production would count it twice.
    for (const id of ["edf", "pv"]) {
      const res = await put(id, { localProduction: true });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("LocalProductionNotApplicable");
    }
    expect(received).toBeNull();
  });

  it("refuses local production behind a separate supply, from either side", async () => {
    // That production never flows through the main meter, so crediting it to
    // the house's self-consumption would invent energy.
    const flagSeparate = await put("ve", { localProduction: true });
    expect(flagSeparate.statusCode).toBe(400);
    expect(flagSeparate.json().error).toBe("LocalProductionNotApplicable");
    const separateFlagged = await put("piscine", { separateSupply: true });
    expect(separateFlagged.statusCode).toBe(400);
    expect(separateFlagged.json().error).toBe("LocalProductionNotApplicable");
    expect(received).toBeNull();
  });

  it("refuses local production on a meter with its own energy counter", async () => {
    // Its history is not integrated by Sowel, so only the Live page would
    // ever read the sign: two surfaces, two stories.
    const res = await put("linky-annexe", { localProduction: true });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("LocalProductionNotPowerOnly");
    expect(received).toBeNull();
  });

  it("refuses retyping a flagged meter into a production meter", async () => {
    const res = await put("piscine", { type: "energy_production_meter" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("LocalProductionNotApplicable");
    const ok = await put("piscine", { type: "energy_production_meter", localProduction: false });
    expect(ok.statusCode).toBe(200);
  });
});

describe("PUT /api/v1/equipments/:id — family (spec 208)", () => {
  let app: ReturnType<typeof Fastify>;
  let received: Record<string, unknown> | null;

  // A plug wired to a radiator, and a light.
  const graph = [
    { id: "plug", name: "Radiateur Bureau", type: "switch" },
    { id: "lamp", name: "Spots", type: "light_onoff" },
  ];

  beforeEach(async () => {
    received = null;
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, {
      equipmentManager: {
        getById: (id: string) => graph.find((e) => e.id === id) ?? null,
        getByIdWithDetails: (id: string) => graph.find((e) => e.id === id) ?? null,
        getAll: () => graph,
        update: (_id: string, input: Record<string, unknown>) => {
          received = input;
          return { id: _id, family: input.family };
        },
      } as unknown as Parameters<typeof registerEquipmentRoutes>[1]["equipmentManager"],
      logger: createLogger("silent").logger,
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const put = (id: string, payload: unknown) =>
    app.inject({ method: "PUT", url: `/api/v1/equipments/${id}`, payload });

  it("forwards a switch's family, and its clearing", async () => {
    expect((await put("plug", { family: "climate" })).statusCode).toBe(200);
    expect(received?.family).toBe("climate");
    expect((await put("plug", { family: null })).statusCode).toBe(200);
    expect(received?.family).toBeNull();
  });

  it("refuses a family on any other type", async () => {
    const res = await put("lamp", { family: "climate" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("FamilyNotApplicable");
    expect(received).toBeNull();
    // Clearing is always accepted: there is nothing to refuse.
    expect((await put("lamp", { family: null })).statusCode).toBe(200);
  });

  it("refuses a family on a switch retyped in the same request", async () => {
    const res = await put("plug", { type: "light_onoff", family: "climate" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("FamilyNotApplicable");
  });

  it("refuses a value that is not a family", async () => {
    const res = await put("plug", { family: "kitchen" });
    expect(res.statusCode).toBe(400);
    expect(received).toBeNull();
  });

  it("leaves it untouched when the body does not mention it", async () => {
    expect((await put("plug", { name: "Prise" })).statusCode).toBe(200);
    expect(received?.family).toBeUndefined();
  });
});

describe("PUT /api/v1/equipments/:id — camera notifications (spec 251)", () => {
  it("passes a valid setting on, and refuses a malformed one", async () => {
    let received: Record<string, unknown> | null = null;
    const app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    const cam = { id: "cam", name: "Cam", type: "camera" };
    registerEquipmentRoutes(app, {
      equipmentManager: {
        getById: () => cam,
        update: (_id: string, input: Record<string, unknown>) => ((received = input), cam),
      } as unknown as Parameters<typeof registerEquipmentRoutes>[1]["equipmentManager"],
      logger: createLogger("silent").logger,
    });
    await app.ready();
    const put = async (cameraNotify: unknown) => {
      received = null;
      const res = await app.inject({
        method: "PUT",
        url: "/api/v1/equipments/cam",
        payload: { cameraNotify },
      });
      return res.statusCode;
    };

    for (const valid of [{}, null, { kinds: ["person"], throttleMs: 60_000 }]) {
      expect(await put(valid)).toBe(200);
      expect(received!["cameraNotify"]).toEqual(valid);
    }
    for (const wrong of [
      { kinds: [] },
      { kinds: ["cat"] },
      { throttleMs: -1 },
      { throttleMs: 90_000_000 },
    ]) {
      expect(await put(wrong)).toBe(400);
      expect(received).toBeNull();
    }
    await app.close();
  });
});

// ── #832 — the feed must not serve a leftover as a current measurement ──
//
// The energy display is this feed's consumer and cannot work a reading's age
// out for itself without restating the rule, which is exactly how the web
// breakdown and the arbitration card came to describe one appliance two
// contradictory ways (#744). The verdict is computed here, from the same
// shared rule the web UI uses.
describe("GET /api/v1/equipments?role=submeter — reading freshness (#832)", () => {
  let app: ReturnType<typeof Fastify>;
  const logger = createLogger("silent").logger;

  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const powerAt = (value: unknown, lastUpdated: string | null, freshnessBudgetMs?: number) => [
    { alias: "power", category: "power", type: "number", value, lastUpdated, freshnessBudgetMs },
  ];

  async function build(fixture: FixtureEq[]) {
    const a = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(a);
    // Only the manager is cast, matching the harness above: a new required
    // field on the deps object should break the build here too.
    registerEquipmentRoutes(a, { equipmentManager: makeManager(fixture), logger });
    await a.ready();
    return a;
  }

  afterEach(async () => {
    if (app) await app.close();
  });

  async function verdicts(fixture: FixtureEq[]) {
    app = await build(fixture);
    const res = await app.inject({ method: "GET", url: "/api/v1/equipments?role=submeter" });
    return Object.fromEntries(
      (res.json() as { name: string; powerReadingCurrent: boolean | null }[]).map((e) => [
        e.name,
        e.powerReadingCurrent,
      ]),
    );
  }

  it("marks a fresh reading current and an aged one not", async () => {
    const v = await verdicts([
      { id: "1", name: "Piscine", type: "energy_meter", dataBindings: powerAt(1233, ago(40_000)) },
      {
        id: "2",
        name: "Chauffe-eau",
        type: "water_heater",
        // The measured case: 560 W drawn, last reported 944 s earlier.
        dataBindings: powerAt(0, ago(944_000)),
      },
    ]);
    expect(v["Piscine"]).toBe(true);
    expect(v["Chauffe-eau"]).toBe(false);
  });

  it("does not call an offline equipment's last reading current", async () => {
    // The feed keeps offline submeters on purpose, so the display can render
    // an "offline since" row. Their last reading is not a live measurement
    // either, however recent: judging on age alone made this feed disagree
    // with the web breakdown about one appliance at one instant.
    const v = await verdicts([
      {
        id: "1",
        name: "Chauffe-eau",
        type: "water_heater",
        status: "offline",
        dataBindings: powerAt(560, ago(30_000)),
      },
    ]);
    expect(v["Chauffe-eau"]).toBe(false);
  });

  it("does not flag a 300 s source four and a half minutes in, whatever its type", async () => {
    // The budget travels on the binding now (spec 175): 2.5 x 300 s. A meter
    // and an appliance reporting at the same cadence get the same answer,
    // where the equipment type used to decide it.
    const v = await verdicts([
      {
        id: "1",
        name: "Lave-linge",
        type: "appliance",
        dataBindings: powerAt(0, ago(270_000), 750_000),
      },
      {
        id: "2",
        name: "Clamp lent",
        type: "energy_meter",
        dataBindings: powerAt(500, ago(270_000), 750_000),
      },
    ]);
    expect(v["Lave-linge"]).toBe(true);
    expect(v["Clamp lent"]).toBe(true);
  });

  it("holds a streaming meter to the window its own cadence earns", async () => {
    // A source reporting every second earns the 120 s floor, so four and a half
    // minutes of silence is a dead meter, not a slow one.
    const v = await verdicts([
      {
        id: "1",
        name: "Clamp rapide",
        type: "energy_meter",
        dataBindings: powerAt(500, ago(270_000), 120_000),
      },
    ]);
    expect(v["Clamp rapide"]).toBe(false);
  });

  it("falls back to the learning window when the engine resolved no budget", async () => {
    // An old client, or a binding the engine could not resolve: 10 minutes,
    // which is what this feed answered before the field existed.
    const v = await verdicts([
      { id: "1", name: "Inconnu", type: "energy_meter", dataBindings: powerAt(500, ago(270_000)) },
      { id: "2", name: "Muet", type: "energy_meter", dataBindings: powerAt(500, ago(700_000)) },
    ]);
    expect(v["Inconnu"]).toBe(true);
    expect(v["Muet"]).toBe(false);
  });

  it("reports null when there is no numeric power reading to judge", async () => {
    // A declared meter awaiting its first report is kept in the feed on
    // purpose (#527); "current" is not a question that applies to it.
    const v = await verdicts([{ id: "1", name: "Neuf", type: "energy_meter", dataBindings: [] }]);
    expect(v["Neuf"]).toBeNull();
  });

  it("leaves the rest of the payload untouched", async () => {
    // Additive: an existing client keeps parsing exactly what it parses today.
    app = await build([
      { id: "1", name: "Piscine", type: "energy_meter", dataBindings: powerAt(1233, ago(40_000)) },
    ]);
    const res = await app.inject({ method: "GET", url: "/api/v1/equipments?role=submeter" });
    const [eq] = res.json() as Record<string, unknown>[];
    expect(eq.id).toBe("1");
    expect(eq.name).toBe("Piscine");
    expect(eq.type).toBe("energy_meter");
    expect((eq.dataBindings as { value: number }[])[0].value).toBe(1233);
  });
});

// ============================================================
// Spec 174 phase 2 — the timed command
// ============================================================

describe("timed command (spec 174 phase 2)", () => {
  let app: ReturnType<typeof Fastify>;
  let saved: Record<string, unknown> | null;
  let armedWith: { id: string; explicit: boolean } | null;

  // A sliding gate: one impulse order, and the contact that makes it eligible.
  const gate = {
    id: "gate",
    name: "Portail",
    type: "gate",
    orderBindings: [{ id: "o1", alias: "command", type: "string" }],
    dataBindings: [{ id: "d1", alias: "state", category: "opening_state", type: "string" }],
    timedCommand: null as unknown,
  };

  // Spec 178 — what the stubbed engine answers the next press with.
  let givesUp = false;
  let stepIndex = 0;
  let nextDurationMs: number | null = 900_000;

  beforeEach(async () => {
    saved = null;
    armedWith = null;
    givesUp = false;
    stepIndex = 0;
    nextDurationMs = 900_000;
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, {
      equipmentManager: {
        getById: (id: string) => (id === gate.id ? gate : null),
        getByIdWithDetails: (id: string) => (id === gate.id ? gate : null),
        getAll: () => [gate],
        update: (_id: string, input: Record<string, unknown>) => {
          saved = input;
          return { id: _id, ...input };
        },
      } as unknown as Parameters<typeof registerEquipmentRoutes>[1]["equipmentManager"],
      timedActionManager: {
        armConfigured: async (id: string) => {
          armedWith = { id, explicit: false };
          if (!gate.timedCommand) {
            const { TimedActionError } = await import("../../equipments/timed-action-manager.js");
            throw new TimedActionError("No timed command configured on this equipment", 409);
          }
          // Spec 178 — null is the press that walked off the top of the ladder.
          if (givesUp) return null;
          return {
            alias: "command",
            value: null,
            revertValue: null,
            expiresAt: "x",
            armedAt: "y",
            stepIndex,
            nextDurationMs,
          };
        },
        arm: async (id: string) => {
          armedWith = { id, explicit: true };
          return { alias: "command", value: null, revertValue: null, expiresAt: "x", armedAt: "y" };
        },
      } as unknown as Parameters<typeof registerEquipmentRoutes>[1]["timedActionManager"],
      logger: createLogger("silent").logger,
    });
    await app.ready();
  });

  afterEach(async () => {
    gate.timedCommand = null;
    await app.close();
  });

  const put = (payload: unknown) =>
    app.inject({ method: "PUT", url: "/api/v1/equipments/gate", payload });
  const arm = (payload?: unknown) =>
    app.inject({ method: "POST", url: "/api/v1/equipments/gate/timed-action", payload });

  it("stores a configuration whose action and revert are the same command", async () => {
    // FR-9b: an impulse. The first draft refused this outright.
    const res = await put({
      timedCommand: { alias: "command", value: null, revertValue: null, durationMs: 900_000 },
    });

    expect(res.statusCode).toBe(200);
    expect(saved?.timedCommand).toEqual({
      alias: "command",
      value: null,
      revertValue: null,
      durationMs: 900_000,
    });
  });

  it("refuses a configuration naming an order the equipment does not carry", async () => {
    const res = await put({
      timedCommand: { alias: "open", value: null, revertValue: null, durationMs: 900_000 },
    });

    // Refused where it is WRITTEN, not where it would be fired.
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("TimedCommandNotEligible");
    expect(saved).toBeNull();
  });

  it("refuses a window outside the bounds", async () => {
    const res = await put({
      timedCommand: { alias: "command", value: null, revertValue: null, durationMs: 500 },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("TimedCommandInvalid");
  });

  it("clears the configuration on null", async () => {
    const res = await put({ timedCommand: null });

    expect(res.statusCode).toBe(200);
    expect(saved).toHaveProperty("timedCommand", null);
  });

  it("arms the stored configuration from an empty body", async () => {
    // FR-13 — this is the call BOTH new surfaces make; a schema requiring
    // `alias` here would 400 every press without any test noticing.
    gate.timedCommand = { alias: "command", value: null, revertValue: null, durationMs: 900_000 };

    const res = await arm({});

    expect(res.statusCode).toBe(200);
    expect(armedWith).toEqual({ id: "gate", explicit: false });
  });

  it("answers 409 when nothing is configured to arm", async () => {
    const res = await arm({});

    expect(res.statusCode).toBe(409);
    // Told apart from "cannot be armed": one is a configuration a user can go
    // and write, the other is an equipment that will never do it.
    expect(res.json().error).toMatch(/No timed command/);
  });

  it("still takes an explicit body, and still validates it", async () => {
    const ok = await arm({
      alias: "command",
      value: null,
      revertValue: null,
      durationMs: 900_000,
    });
    expect(ok.statusCode).toBe(200);
    expect(armedWith).toEqual({ id: "gate", explicit: true });

    // Naming an alias brings the other two with it.
    const bad = await arm({ alias: "command" });
    expect(bad.statusCode).toBe(400);
  });

  // ── Spec 178 — the ladder, over the wire ─────────────────────

  it("stores a ladder and forces the duration onto its first step", async () => {
    // FR-1. Two places claiming what the first press does is how they come to
    // disagree, so the API keeps exactly one of them.
    const res = await put({
      timedCommand: {
        alias: "command",
        value: null,
        revertValue: null,
        durationMs: 0,
        durationStepsMs: [900_000, 1_800_000, 3_600_000],
      },
    });

    expect(res.statusCode).toBe(200);
    expect(saved?.timedCommand).toEqual({
      alias: "command",
      value: null,
      revertValue: null,
      durationMs: 900_000,
      durationStepsMs: [900_000, 1_800_000, 3_600_000],
    });
  });

  it("refuses a broken ladder, naming the rule, and persists nothing", async () => {
    const cases: Array<[string, number[]]> = [
      ["a ladder of one", [900_000]],
      ["seven rungs", [1, 2, 3, 4, 5, 6, 7].map((n) => n * 60_000)],
      ["a rung that does not grow", [1_800_000, 900_000]],
      ["a rung below the floor", [500, 900_000]],
      ["a rung past the ceiling", [900_000, 48 * 3_600_000]],
    ];
    for (const [what, durationStepsMs] of cases) {
      const res = await put({
        timedCommand: {
          alias: "command",
          value: null,
          revertValue: null,
          durationMs: 900_000,
          durationStepsMs,
        },
      });
      expect(res.statusCode, what).toBe(400);
      expect(res.json().error, what).toBe("TimedCommandStepsInvalid");
      expect(typeof res.json().message, what).toBe("string");
      expect(saved, what).toBeNull();
    }
  });

  it("answers the climbing press with the rung and the next length", async () => {
    gate.timedCommand = { alias: "command", value: null, revertValue: null, durationMs: 900_000 };
    stepIndex = 1;
    nextDurationMs = 3_600_000;

    const res = await arm({});

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ stepIndex: 1, nextDurationMs: 3_600_000 });
  });

  it("answers the give-up press explicitly, not with a bare 204", async () => {
    // FR-5. A surface has to tell "the window is gone because you asked" from a
    // call that failed, and from a window that simply expired.
    gate.timedCommand = { alias: "command", value: null, revertValue: null, durationMs: 900_000 };
    givesUp = true;

    const res = await arm({});

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ disarmed: true });
  });
});

describe("private values (#1528)", () => {
  const ADDRESS = "https://relay.example.invalid/abc/live/snapshot.jpg";
  const camera = {
    id: "cam",
    type: "camera",
    status: "online",
    orderBindings: [],
    dataBindings: [
      { alias: "picture", category: "camera_snapshot_url", value: ADDRESS },
      // The owner gave the reading another category (spec 245): still an address.
      {
        alias: "stream",
        category: "generic",
        defaultCategory: "camera_stream_url",
        value: ADDRESS,
      },
      { alias: "monitoring", category: "camera_monitoring", value: true },
    ],
  };

  it("keeps the camera address on the server, whichever route answers", async () => {
    const app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerEquipmentRoutes(app, {
      equipmentManager: {
        getAllWithDetails: () => [camera],
        getByIdWithDetails: () => camera,
        createWithAutoBindings: () => camera,
      },
      logger: createLogger("silent").logger,
    } as unknown as Parameters<typeof registerEquipmentRoutes>[1]);
    await app.ready();
    const answers = await Promise.all([
      app.inject({ url: "/api/v1/equipments" }),
      app.inject({ url: "/api/v1/equipments?type=camera" }),
      app.inject({ url: "/api/v1/equipments/cam" }),
      app.inject({
        method: "POST",
        url: "/api/v1/equipments",
        payload: { name: "Cam", type: "camera", zoneId: "z", deviceIds: ["d"] },
      }),
    ]);
    await app.close();
    for (const res of answers) {
      expect(res.statusCode).toBeLessThan(300);
      expect(res.body).not.toContain("relay.example.invalid");
      const body = res.json();
      const equipment = Array.isArray(body) ? body[0] : body;
      expect(equipment.dataBindings.map((b: { value: unknown }) => b.value)).toEqual([
        PRIVATE_VALUE,
        PRIVATE_VALUE,
        true,
      ]);
    }
    expect(camera.dataBindings[0].value).toBe(ADDRESS);
  });
});

describe("POST /equipments with a direction (spec 258)", () => {
  it.each([undefined, ["clamp"]])("passes it on (devices %j)", async (deviceIds) => {
    const seen: unknown[] = [];
    const make = (input: unknown) => {
      seen.push(input);
      return { id: "b", dataBindings: [] };
    };
    const app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerEquipmentRoutes(app, {
      equipmentManager: { create: make, createWithAutoBindings: make },
      logger: createLogger("silent").logger,
    } as unknown as Parameters<typeof registerEquipmentRoutes>[1]);
    await app.ready();
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/equipments",
      payload: {
        name: "B",
        type: "home_battery",
        zoneId: "z",
        invertDirection: true,
        ...(deviceIds && { deviceIds }),
      },
    });
    await app.close();
    expect(res.statusCode).toBe(201);
    expect(seen).toEqual([expect.objectContaining({ invertDirection: true })]);
  });
});

// A wall display reads this list and works out the house's consumption from it:
// a battery gone silent must say so, by the Live page's own rule.
describe("GET /api/v1/equipments: a home battery's reading (spec 258)", () => {
  const MIN = 60_000;
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const power = (value: unknown, lastUpdated: string | null, freshnessBudgetMs?: number) => ({
    alias: "battery_power",
    category: "battery_power",
    type: "number",
    value,
    lastUpdated,
    freshnessBudgetMs,
  });
  const level = (lastUpdated: string) => ({
    alias: "battery_level",
    category: "battery_level",
    type: "number",
    value: 60,
    lastUpdated,
  });
  const battery = (dataBindings: FixtureEq["dataBindings"], status = "online"): FixtureEq => ({
    id: "b",
    name: "Batterie",
    type: "home_battery",
    status,
    dataBindings,
  });

  async function get(fixture: FixtureEq[], query = "") {
    const app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerEquipmentRoutes(app, {
      equipmentManager: makeManager(fixture),
      logger: createLogger("silent").logger,
    });
    await app.ready();
    const res = await app.inject({ method: "GET", url: `/api/v1/equipments${query}` });
    await app.close();
    return res;
  }

  it.each<[string, FixtureEq, boolean | null]>([
    ["a recent power", battery([power(1850, ago(30_000), 2 * MIN)]), true],
    ["a battery that repeats 0 W at rest", battery([power(0, ago(30_000), 2 * MIN)]), true],
    ["a power past its budget", battery([power(1850, ago(3 * MIN), 2 * MIN)]), false],
    ["0 W past its budget", battery([power(0, ago(3 * MIN), 2 * MIN)]), false],
    // A cloud polled every 300 s: its budget is 750 s, the same age is current.
    ["a slow source within its budget", battery([power(1850, ago(12 * MIN), 750_000)]), true],
    ["a slow source past its budget", battery([power(1850, ago(13 * MIN), 750_000)]), false],
    ["no budget yet, 9 min", battery([power(1850, ago(9 * MIN))]), true],
    ["no budget yet, 11 min", battery([power(1850, ago(11 * MIN))]), false],
    ["an offline battery", battery([power(1850, ago(1000), 2 * MIN)], "offline"), false],
    ["a power no battery has", battery([power(250_000, ago(1000), 2 * MIN)]), false],
    ["a power without a date", battery([power(1850, null, 2 * MIN)]), false],
    ["a battery that never reported", battery([power(null, null)]), null],
    ["a level alone", battery([level(ago(1000))]), null],
    ["no binding", battery([], "offline"), null],
    [
      "a power the other meters contradict",
      battery([{ ...power(1850, ago(1000), 2 * MIN), contradicted: true }]),
      false,
    ],
    // The power of a separate meter, the level of the battery's own device.
    [
      "a silent meter beside a talking battery",
      battery([level(ago(1000)), power(1850, ago(3 * MIN), 2 * MIN)]),
      false,
    ],
    [
      "an offline meter beside a talking battery",
      battery(
        [level(ago(1000)), { ...power(1850, ago(1000), 2 * MIN), deviceOffline: true }],
        "degraded",
      ),
      false,
    ],
    [
      "a talking meter beside a lost battery",
      battery(
        [{ ...level(ago(60 * MIN)), deviceOffline: true }, power(1850, ago(1000), 2 * MIN)],
        "degraded",
      ),
      true,
    ],
  ])("%s", async (_case, eq, expected) => {
    for (const query of ["", "?type=home_battery", "?type=main_energy_meter,home_battery"]) {
      const [read] = (await get([eq], query)).json();
      expect(read).toHaveProperty("powerReadingCurrent", expected);
    }
  });

  it("changes no other equipment, and nothing in a house without a battery", async () => {
    const others: FixtureEq[] = [
      { id: "1", name: "Lampe", type: "light_onoff", status: "online", dataBindings: [] },
      {
        id: "2",
        name: "Compteur",
        type: "main_energy_meter",
        status: "online",
        dataBindings: [{ ...power(400, ago(1000)), alias: "power", category: "power" }],
      },
      // A battery's reading on something else: an annex mirrors it as a sensor.
      { ...battery([power(1850, ago(1000))]), id: "3", type: "sensor" },
    ];
    expect((await get(others)).body).toBe(JSON.stringify(others));
    const listed = (await get([...others, battery([power(1850, ago(1000))])])).json();
    expect(listed.slice(0, 3)).toEqual(JSON.parse(JSON.stringify(others)));
  });
});
