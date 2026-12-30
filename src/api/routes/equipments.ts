import type { FastifyInstance } from "fastify";
import type { DeviceChoice, EquipmentManager } from "../../equipments/equipment-manager.js";
import { EquipmentError } from "../../equipments/equipment-manager.js";
import type { TimedActionManager } from "../../equipments/timed-action-manager.js";
import {
  MAX_DURATION_MS,
  MIN_DURATION_MS,
  TimedActionError,
} from "../../equipments/timed-action-manager.js";
import {
  derivesEnergyFromPower,
  isSubmeterEquipment,
  METERING_RELAY_TYPES,
} from "../../equipments/metering.js";
import { isTimedCommandEligible, validateDurationSteps } from "../../shared/timed-command.js";
import { EQUIPMENT_FAMILIES } from "../../shared/constants.js";
import type {
  EnergyLoadProfile,
  EquipmentFamily,
  EquipmentType,
  SolarProfile,
  TimedCommand,
} from "../../shared/types.js";
import { BUDGET_LEARNING_MS, classifyPowerReading } from "../../shared/reading-freshness.js";
import {
  HOME_BATTERY_POWER_CATEGORY,
  readHomeBattery,
} from "../../shared/home-battery-contract.js";
import { maskPrivateReadings } from "../../shared/private-values.js";
import type { Logger } from "../../core/logger.js";
import type { IntentService } from "../../equipments/intents.js";
import { EQUIPMENT_INTENTS } from "../../shared/types.js";
import type { DataCategory, EquipmentIntent, EquipmentWithDetails } from "../../shared/types.js";

interface EquipmentsDeps {
  equipmentManager: EquipmentManager;
  /** Spec 174. Absent in the test harnesses that do not wire it. */
  timedActionManager?: TimedActionManager;
  /** Spec 239. Absent in the test harnesses that do not wire it. */
  intentService?: IntentService;
  logger: Logger;
}

// Spec 239 — what `value` may be depends on the equipment: the service checks it.
const intentBodySchema = {
  type: "object",
  required: ["intent"],
  properties: {
    intent: { type: "string", enum: [...EQUIPMENT_INTENTS] },
    value: { type: ["number", "string"] },
  },
};

// Spec 267 — a device id to the channel wanted of it.
const channelsSchema = {
  type: "object",
  additionalProperties: { type: "string", minLength: 1 },
};

// Input schemas (issue #452). They encode the same rules the handlers checked
// by hand: name required and non-blank (<=100), type/zoneId required,
// description <=500, and the energy-profile bounds. Unknown fields stay
// unconstrained (additionalProperties defaults to allowed), so extra keys pass
// through and are ignored, exactly as before. The energyProfile rounding and
// the core-owned `learned` merge stay in the handler — they are business logic,
// not validation.
const createEquipmentBodySchema = {
  type: "object",
  required: ["name", "type", "zoneId"],
  properties: {
    name: { type: "string", pattern: "\\S", maxLength: 100 },
    type: { type: "string", minLength: 1 },
    zoneId: { type: "string", minLength: 1 },
    // null is allowed (create with no description), matching the old check that
    // only rejected an over-long non-empty string.
    description: { type: ["string", "null"], maxLength: 500 },
    invertDirection: { type: "boolean" },
    channels: channelsSchema,
  },
};

const replaceDevicesBodySchema = {
  type: "object",
  required: ["deviceIds"],
  properties: {
    deviceIds: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
    channels: channelsSchema,
    invertDirection: { type: "boolean" },
  },
};

import {
  DETECTION_KINDS,
  MAX_NOTIFY_THROTTLE_MS,
  type CameraNotify,
} from "../../shared/camera-detection.js";
import { validateSolarProfile } from "../../energy/pv/solar-profile.js";
import { NON_SUBMETER_TYPES } from "../../equipments/metering.js";
import { wouldCycle } from "../../energy/metering-nesting.js";

const updateEquipmentBodySchema = {
  type: "object",
  properties: {
    name: { type: "string", pattern: "\\S", maxLength: 100 },
    // Declared so a client can see it (spec 190). The manager checks only that
    // the type exists: specs 081 and 183 rely on changing it through the API.
    type: { type: "string", minLength: 1 },
    description: { type: ["string", "null"], maxLength: 500 },
    energyProfile: {
      type: ["object", "null"],
      required: ["class", "nominalPowerW", "minOnS", "minOffS"],
      properties: {
        class: { enum: ["comfort", "deferrable"] },
        nominalPowerW: { type: "number", exclusiveMinimum: 0, maximum: 30000 },
        minOnS: { type: "number", minimum: 0 },
        minOffS: { type: "number", minimum: 0 },
        toleratedImportW: { type: "number", minimum: 0, maximum: 30000 },
        // #631 — shutdown inertia; one day is far beyond any real load.
        releaseDelayS: { type: "number", minimum: 0, maximum: 86400 },
      },
    },
    requireConfirmation: { type: "boolean" },
    invertDirection: { type: "boolean" },
    // Spec 188 O10 — `null` hands the choice back to the type's default.
    trackOrderOutcome: { type: ["boolean", "null"] },
    // Spec 173 — id of the meter that already counts this equipment, or null.
    meteringParentId: { type: ["string", "null"], minLength: 1 },
    // Spec 179 — this meter is fed by a separate supply.
    separateSupply: { type: "boolean" },
    // Spec 195 — negative power on this meter is local production.
    localProduction: { type: "boolean" },
    // Spec 208 — a switch's family, or null for none (the plugs).
    family: { type: ["string", "null"], enum: [...EQUIPMENT_FAMILIES, null] },
    // Spec 191 — this electric vehicle is a plug-in hybrid (no cost per 100 km).
    plugInHybrid: { type: "boolean" },
    // Spec 193 — an EV charger's usual vehicle (an electric_vehicle id), or null.
    usualVehicleId: { type: ["string", "null"], minLength: 1 },
    // Spec 174 phase 2 — the timed command this equipment offers, or null to
    // clear it. `value` and `revertValue` are deliberately unconstrained: an
    // order carries a boolean, an enum string, a number or nothing at all
    // depending on its binding, and the handler checks the alias and the
    // duration against the equipment itself.
    timedCommand: {
      type: ["object", "null"],
      required: ["alias", "durationMs"],
      properties: {
        alias: { type: "string", minLength: 1 },
        durationMs: { type: "number" },
        // Spec 178 — the ladder. Shape only here; the rules that make a ladder
        // usable (increasing, in bounds, 2..6 rungs) are named one by one in
        // the handler, so a rejection says which one was broken.
        durationStepsMs: { type: "array", items: { type: "number" } },
      },
    },
    // Spec 251: a camera's notifications, or null to turn them off. An absent
    // field takes its default: every kind the camera reports, five minutes.
    cameraNotify: {
      type: ["object", "null"],
      additionalProperties: false,
      properties: {
        kinds: {
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: { type: "string", enum: [...DETECTION_KINDS] },
        },
        throttleMs: { type: "integer", minimum: 0, maximum: MAX_NOTIFY_THROTTLE_MS },
      },
    },
    // Spec 160 — declared array geometry. The bounds are the same ones
    // `validateSolarProfile` enforces, repeated here so a malformed body is
    // refused at the edge rather than silently dropped when read back.
    solarProfile: {
      type: ["object", "null"],
      required: ["planes"],
      properties: {
        planes: {
          type: "array",
          maxItems: 20,
          items: {
            type: "object",
            required: ["tiltDeg", "azimuthDeg", "peakWc"],
            properties: {
              tiltDeg: { type: "number", minimum: 0, maximum: 90 },
              azimuthDeg: { type: "number", minimum: 0, exclusiveMaximum: 360 },
              peakWc: { type: "number", exclusiveMinimum: 0, maximum: 1000000 },
            },
          },
        },
        // Spec 161 — the array has been in this configuration since. Declared
        // here rather than left as an unlisted extra property so a client can
        // see it exists and a malformed one is refused at the edge. A date that
        // is merely wrong (future, too old) is not an error: it is discarded
        // when the backfill window is resolved.
        since: { type: ["string", "null"], maxLength: 40 },
      },
    },
  },
};

// Binding bodies (issue #452). Old guards: `!deviceDataId` / `!deviceOrderId`
// (bare truthiness, so minLength 1) and `!alias?.trim()` (rejects a blank or
// whitespace-only alias). The alias uses a `\S` pattern (a non-blank char) but,
// unlike name, NO maxLength — the old check never capped its length. The handler
// keeps `alias.trim()` normalization.
const nonBlankAlias = { type: "string", pattern: "\\S" };
// Spec 174 — arm a timed action. `value` and `revertValue` are deliberately
// unconstrained: an order carries a boolean, an enum string or a number
// depending on its binding, and the resolution against that binding happens in
// executeOrder, which is the one place that knows the shape.
// An explicit body carries the three values; an EMPTY body arms what the
// equipment's own configuration says (FR-13), so a tile does not restate values
// it does not own. `required` would forbid the empty form, hence
// `dependentRequired`: naming an alias is what makes the rest mandatory.
const armTimedActionBodySchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    durationMs: { type: "number", minimum: MIN_DURATION_MS, maximum: MAX_DURATION_MS },
  },
  // `dependencies`, not `dependentRequired`: Fastify's Ajv runs draft-07 in
  // strict mode and refuses the 2019-09 keyword outright, at BOOT — the whole
  // server fails to start, not just this route.
  dependencies: { alias: ["revertValue", "durationMs"] },
};

const addDataBindingBodySchema = {
  type: "object",
  required: ["deviceDataId", "alias"],
  properties: { deviceDataId: { type: "string", minLength: 1 }, alias: nonBlankAlias },
};
const setDataBindingBodySchema = {
  type: "object",
  required: ["category"],
  properties: { category: { type: ["string", "null"] } },
};
const addOrderBindingBodySchema = {
  type: "object",
  required: ["deviceOrderId", "alias"],
  properties: { deviceOrderId: { type: "string", minLength: 1 }, alias: nonBlankAlias },
};

/**
 * Spec 258: whether a home battery's power may be drawn as a live measurement,
 * null when it has none. `fresh` is the rule of the Live page; a number it does
 * not believe is `false`, not `null`.
 */
function homeBatteryReadingCurrent(eq: EquipmentWithDetails, now: number): boolean | null {
  const power = eq.dataBindings.find((b) => b.category === HOME_BATTERY_POWER_CATEGORY);
  return typeof power?.value === "number" ? readHomeBattery(eq, now).fresh : null;
}

export function registerEquipmentRoutes(app: FastifyInstance, deps: EquipmentsDeps): void {
  const { equipmentManager, timedActionManager, intentService } = deps;

  // Spec 239 — read from the same handlers the intent route runs, so a caller
  // never copies the eligibility rules.
  // What a client may read of an equipment: its private values masked (#1528).
  const forClient = (eq: EquipmentWithDetails): EquipmentWithDetails => ({
    ...eq,
    dataBindings: maskPrivateReadings(eq.dataBindings),
    ...(intentService && { intents: intentService.capabilities(eq) }),
  });

  // GET /api/v1/equipments — List all equipments with bindings and current data.
  // Optional ?type=<EquipmentType> narrows the response to one type, or several
  // (comma separated, or the key repeated: spec 274).
  // Optional ?role=submeter returns the consumption submeter set: ANY equipment
  // carrying a numeric power/energy channel except the house total / production
  // meters (#523 — a metering thermostat, appliance, pool_pump, ... all qualify),
  // i.e. every equipment isSubmeterEquipment considers a per-usage meter.
  //
  // The energy display (#224) has long queried ?type=energy_meter to get "the
  // submeter clamps". Since metering relays (#521) and then any metered load
  // (#523) became submeters, that literal type filter would drop them, so
  // ?type=energy_meter is honoured as the submeter role too — the unflashed
  // display picks up the broader set without a reflash. New clients should use
  // ?role=submeter. The result is ORDERED so a fixed-capacity client (the
  // display caps at 8) keeps dedicated meters/clamps first, then metering
  // relays, then other metered loads, each group by name — a deterministic
  // truncation instead of unstable insertion order.
  //
  // This feed is the LIVE-power breakdown source (the energy display is its sole
  // consumer). An equipment that qualifies as a submeter only through a
  // cumulative `energy` (Wh) channel — e.g. a SmartThings appliance whose sole
  // `power` binding is a boolean on/off state, not watts — has no live watts to
  // draw and would otherwise render as a "no measurement" row on the display.
  // Mirror the web UI fix (#560, ui submeter-helpers `readSubmeterReading`): keep
  // a submeter only when it can contribute a live segment or is meaningful as a
  // legend row. See #590.  Kept when the equipment:
  //   - is offline — an "offline since X" row is meaningful, not noise; OR
  //   - is a declared `energy_meter` — it renders pending before its first
  //     report (#527), same carve-out isSubmeterEquipment makes on type alone.
  //     Deliberate divergence from #560: an online energy_meter with no numeric
  //     `power` still shows "pas de mesure" on current firmware, kept on purpose
  //     because a declared meter awaiting data is not noise the way an
  //     energy-only appliance is; OR
  //   - carries a NUMERIC `power` binding — the only shape that yields live
  //     watts. The `type === "number"` gate rejects a boolean `power` state
  //     (SmartThings on/off) exactly as `hasMeteringBinding` does.
  //
  // Unknown ?type values yield an empty list rather than 400 so callers can
  // safely pass-through user input without their own validation.
  app.get<{ Querystring: { type?: string | string[]; role?: string } }>(
    "/api/v1/equipments",
    async (request) => {
      const all = equipmentManager.getAllWithDetails().map(forClient);
      const { role } = request.query;
      const type = [request.query.type ?? []].flat().join(",");
      if (role === "submeter" || type === "energy_meter") {
        const rank = (t: EquipmentType): number =>
          t === "energy_meter" ? 0 : METERING_RELAY_TYPES.has(t) ? 1 : 2;
        const hasLivePower = (eq: (typeof all)[number]): boolean =>
          eq.status === "offline" ||
          eq.type === "energy_meter" ||
          eq.dataBindings.some((b) => b.alias === "power" && b.type === "number");
        const now = Date.now();
        return all
          .filter((eq) => isSubmeterEquipment(eq.type, eq.dataBindings))
          .filter(hasLivePower)
          .sort((a, b) => rank(a.type) - rank(b.type) || a.name.localeCompare(b.name))
          .map((eq) => {
            // Issue #832. This feed served whatever the plug last said, at
            // full weight, however old: the 124-day wood-stove reading and the
            // water heater's sixteen-minute-old 0 W shipped here unqualified,
            // exactly as they once did to the web breakdown (#744). A client
            // cannot work the age out for itself without restating the rule,
            // and a restated rule is what let the two web surfaces disagree.
            //
            // Additive rather than a null value: the field is new, so an
            // existing client keeps the payload it parses today, and one that
            // reads the flag can stop drawing a leftover as a live segment.
            const binding = eq.dataBindings.find((b) => b.alias === "power");
            const verdict = classifyPowerReading({
              status: eq.status,
              value: binding?.value,
              lastUpdated: binding?.lastUpdated,
              equipmentType: eq.type,
              now,
              // The budget the engine resolved from this source's own cadence
              // (spec 175). Without it this feed judged a 300 s poller against
              // a two-minute window and called a healthy meter outdated, while
              // the banner drawing the same meter stayed silent.
              budgetMs: binding?.freshnessBudgetMs ?? BUDGET_LEARNING_MS,
            });
            // An offline equipment is kept in the feed on purpose, so the
            // display can render an "offline since" row. Its last reading is
            // not a live measurement either, and answering `true` there was
            // the same defect through a different door: the web breakdown
            // said "offline" while this feed called the reading current, for
            // one appliance, at one instant.
            const powerReadingCurrent = verdict === "missing" ? null : verdict === "current";
            return { ...eq, powerReadingCurrent };
          });
      }
      // Spec 274: one or several types, comma separated. Alone, `energy_meter`
      // is the submeter feed above; in a list it is the type itself.
      const types = type ? new Set(type.split(",").map((t) => t.trim())) : null;
      const listed = types ? all.filter((eq) => types.has(eq.type)) : all;
      // Spec 258: the same flag on a home battery, for the same reason. A battery
      // can go silent while its device still reads online.
      const now = Date.now();
      return listed.map((eq) =>
        eq.type === "home_battery"
          ? { ...eq, powerReadingCurrent: homeBatteryReadingCurrent(eq, now) }
          : eq,
      );
    },
  );

  // GET /api/v1/equipments/:id — Get equipment with bindings and current data
  app.get<{ Params: { id: string } }>("/api/v1/equipments/:id", async (request, reply) => {
    const equipment = equipmentManager.getByIdWithDetails(request.params.id);
    if (!equipment) {
      return reply.code(404).send({ error: "Equipment not found" });
    }
    return forClient(equipment);
  });

  // POST /api/v1/equipments — Create equipment (with optional auto-binding from devices)
  app.post<{
    Body: {
      name: string;
      type: EquipmentType;
      zoneId: string;
      icon?: string;
      description?: string;
      deviceIds?: string[];
      channels?: Record<string, string>;
      invertDirection?: boolean;
    };
  }>(
    "/api/v1/equipments",
    { schema: { body: createEquipmentBodySchema } },
    async (request, reply) => {
      const { name, type, zoneId, icon, description, deviceIds, channels, invertDirection } =
        request.body;

      try {
        if (deviceIds && deviceIds.length > 0) {
          const equipment = equipmentManager.createWithAutoBindings({
            name: name.trim(),
            type,
            zoneId,
            icon,
            description,
            deviceIds,
            channels,
            invertDirection,
          });
          return reply
            .code(201)
            .send({ ...equipment, dataBindings: maskPrivateReadings(equipment.dataBindings) });
        }

        const equipment = equipmentManager.create({
          name: name.trim(),
          type,
          zoneId,
          icon,
          description,
          invertDirection,
        });
        return reply.code(201).send(equipment);
      } catch (err) {
        return handleEquipmentError(reply, err);
      }
    },
  );

  // PUT /api/v1/equipments/:id/devices — Give it other devices (spec 267): every
  // binding replaced, or none. Not a field of the partial update below, which six
  // panels send: replacing the bindings must never depend on an echoed field.
  app.put<{
    Params: { id: string };
    Body: DeviceChoice & { invertDirection?: boolean };
  }>(
    "/api/v1/equipments/:id/devices",
    { schema: { body: replaceDevicesBodySchema } },
    async (request, reply) => {
      const { deviceIds, channels, invertDirection } = request.body;
      try {
        const equipment = equipmentManager.replaceDevices(request.params.id, {
          deviceIds,
          channels,
          invertDirection,
        });
        return forClient(equipment);
      } catch (err) {
        return handleEquipmentError(reply, err);
      }
    },
  );

  // PUT /api/v1/equipments/:id — Update equipment
  app.put<{
    Params: { id: string };
    Body: {
      name?: string;
      type?: EquipmentType;
      zoneId?: string;
      icon?: string | null;
      description?: string | null;
      enabled?: boolean;
      energyProfile?: EnergyLoadProfile | null;
      requireConfirmation?: boolean;
      invertDirection?: boolean;
      trackOrderOutcome?: boolean | null;
      solarProfile?: SolarProfile | null;
      meteringParentId?: string | null;
      separateSupply?: boolean;
      localProduction?: boolean;
      family?: EquipmentFamily | null;
      plugInHybrid?: boolean;
      usualVehicleId?: string | null;
      timedCommand?: TimedCommand | null;
      cameraNotify?: Partial<CameraNotify> | null;
    };
  }>(
    "/api/v1/equipments/:id",
    { schema: { body: updateEquipmentBodySchema } },
    async (request, reply) => {
      const body = request.body ?? {};

      // Spec 230 (FR9) — an annex's equipment is refused before any check of
      // the body, so the answer is the same whatever was sent.
      if (equipmentManager.getById(request.params.id)?.annexId) {
        try {
          equipmentManager.refuseIfMirrored(request.params.id);
        } catch (err) {
          return handleEquipmentError(reply, err);
        }
      }

      // Spec 140 — the schema validates the flexible-load declaration; round the
      // values and merge back the core-owned `learned` field, which is stripped
      // from user writes.
      if (body.energyProfile !== undefined && body.energyProfile !== null) {
        const p = body.energyProfile;
        const existing = equipmentManager.getById(request.params.id);
        body.energyProfile = {
          class: p.class,
          nominalPowerW: Math.round(p.nominalPowerW),
          minOnS: Math.round(p.minOnS),
          minOffS: Math.round(p.minOffS),
          toleratedImportW:
            p.toleratedImportW !== undefined ? Math.round(p.toleratedImportW) : undefined,
          // The UI sends it (#631); the rebuild used to drop it, so a saved
          // shutdown inertia never reached the arbiter.
          releaseDelayS: p.releaseDelayS !== undefined ? Math.round(p.releaseDelayS) : undefined,
          learned: existing?.energyProfile?.learned,
        };
      }

      // Spec 160 — the schema bounds each field; this refuses a profile the
      // model would reject anyway, with the offending plane named.
      if (body.solarProfile) {
        const errors = validateSolarProfile(body.solarProfile);
        if (errors.length > 0) {
          return reply.status(400).send({
            error: "Invalid solar profile",
            details: errors,
          });
        }
      }

      // Spec 173 — a meter declared inside another one. Refused here rather than
      // at the database, which would only see a foreign key: the three ways to
      // get this wrong (yourself, a loop, the house total) each deserve to be
      // named, and the check is on the resulting graph, not on the pair.
      if (body.meteringParentId) {
        const parent = equipmentManager.getById(body.meteringParentId);
        if (!parent) {
          return reply.status(404).send({ error: "Metering parent not found" });
        }
        if (body.meteringParentId === request.params.id) {
          return reply.status(400).send({
            error: "MeteringParentSelf",
            message: "An equipment cannot be metered by itself",
          });
        }
        // The same rule enrolment uses, not just the blocklist: a lamp or a
        // bare relay is not a house total, but it is not a meter either, and
        // accepting it would persist a declaration that does nothing at all in
        // the breakdown. The picker already refuses it; the API has to agree.
        const parentDetails = equipmentManager.getByIdWithDetails(body.meteringParentId);
        if (
          !parentDetails ||
          !isSubmeterEquipment(parentDetails.type, parentDetails.dataBindings)
        ) {
          return reply.status(400).send({
            error: "MeteringParentNotSubmeter",
            message: NON_SUBMETER_TYPES.has(parent.type)
              ? `${parent.name} is a house total or a production meter, not a submeter`
              : `${parent.name} does not measure consumption, so nothing can be counted inside it`,
          });
        }
        if (wouldCycle(equipmentManager.getAll(), request.params.id, body.meteringParentId)) {
          return reply.status(400).send({
            error: "MeteringParentCycle",
            message: "That declaration would make a meter contain itself",
          });
        }
        // Spec 179 — a meter on a separate supply is outside the partition, so
        // "already counted by it" cannot be true of anything the partition
        // renders.
        if (parentDetails.separateSupply) {
          return reply.status(400).send({
            error: "MeteringParentSeparateSupply",
            message: `${parent.name} is fed by a separate supply, so nothing in the house partition can be counted inside it`,
          });
        }
      }

      // Spec 179 — the reference and the production surfaces are what the
      // reconciliation is FOR; declaring them "outside it" is a contradiction,
      // and silently storing it would do nothing at all. Checked on the
      // RESULTING (type, flag) pair, not on the request alone: a type change to
      // the house total on an already-flagged meter reaches the same forbidden
      // state without ever writing `separateSupply: true`, and retyping it back
      // later would silently resurrect the flag.
      if (body.separateSupply === true || body.type !== undefined) {
        const current = equipmentManager.getById(request.params.id);
        if (!current) {
          return reply.status(404).send({ error: "Equipment not found" });
        }
        const resultingType = body.type ?? current.type;
        const resultingFlag = body.separateSupply ?? current.separateSupply ?? false;
        if (resultingFlag && NON_SUBMETER_TYPES.has(resultingType)) {
          return reply.status(400).send({
            error: "SeparateSupplyNotApplicable",
            message: `${current.name} is the house total or a production meter: the reconciliation reference cannot be outside itself`,
          });
        }
      }

      // Spec 195 — local production is read off a submeter's negative power and
      // added to the house's solar. On the house total or a production meter it
      // would count that meter twice; behind a separate supply it would credit
      // the house with energy that never flowed through its main meter. Checked
      // on the RESULTING (type, flags) triple, for the reason given just above.
      if (
        body.localProduction === true ||
        body.separateSupply === true ||
        body.type !== undefined
      ) {
        const current = equipmentManager.getById(request.params.id);
        if (!current) {
          return reply.status(404).send({ error: "Equipment not found" });
        }
        const resultingType = body.type ?? current.type;
        const resultingFlag = body.localProduction ?? current.localProduction ?? false;
        const resultingSeparate = body.separateSupply ?? current.separateSupply ?? false;
        if (resultingFlag && (NON_SUBMETER_TYPES.has(resultingType) || resultingSeparate)) {
          return reply.status(400).send({
            error: "LocalProductionNotApplicable",
            message: resultingSeparate
              ? `${current.name} is fed by a separate supply: its production never reaches the house`
              : `${current.name} is the house total or a production meter: it cannot also carry local production`,
          });
        }
        // Only a meter whose energy Sowel derives from power can be split by
        // sign. One with its own energy counter would keep its history
        // unchanged while the Live page read its sign: two surfaces, two stories.
        if (body.localProduction === true) {
          const details = equipmentManager.getByIdWithDetails(request.params.id);
          if (!details || !derivesEnergyFromPower(resultingType, details.dataBindings)) {
            return reply.status(400).send({
              error: "LocalProductionNotPowerOnly",
              message: `${current.name} reports its own energy counter: local production applies to a meter that reports power only`,
            });
          }
        }
      }

      // Spec 208 — only a switch carries a family: every other type has a fixed
      // one, and a stored value it could never show would only confuse the
      // next reader. Checked on the resulting type, like the flags above.
      if (body.family !== undefined && body.family !== null) {
        const current = equipmentManager.getById(request.params.id);
        if (!current) {
          return reply.status(404).send({ error: "Equipment not found" });
        }
        const resultingType = body.type ?? current.type;
        if (resultingType !== "switch") {
          return reply.status(400).send({
            error: "FamilyNotApplicable",
            message: `${current.name} is a ${resultingType}: only a switch can be given a family`,
          });
        }
      }

      // Spec 174 phase 2 — a timed command is validated where it is WRITTEN, not
      // where it is fired: a configuration naming an order the equipment does not
      // carry would otherwise sit there until somebody pressed the control.
      if (body.timedCommand) {
        const details = equipmentManager.getByIdWithDetails(request.params.id);
        if (!details) {
          return reply.status(404).send({ error: "Equipment not found" });
        }
        const { alias, durationMs } = body.timedCommand;
        // Spec 178 — with a ladder, `durationMs` is about to be replaced by the
        // first rung, so refusing the value the client sent would reject a
        // perfectly honest body (the ladder IS the truth) over a field nobody
        // reads. The rungs themselves are checked below.
        const steps = body.timedCommand.durationStepsMs;
        if (steps === undefined && (durationMs < MIN_DURATION_MS || durationMs > MAX_DURATION_MS)) {
          return reply.status(400).send({
            error: "TimedCommandInvalid",
            message: `Duration must be between ${MIN_DURATION_MS / 1000}s and ${MAX_DURATION_MS / 3_600_000}h`,
          });
        }
        if (!isTimedCommandEligible(details, alias)) {
          return reply.status(400).send({
            error: "TimedCommandNotEligible",
            message: `${details.name} needs the order "${alias}" and a state reading tied to it`,
          });
        }
        // Spec 178 FR-1 — the ladder a further press walks up. Validated where
        // it is written, and `durationMs` is then FORCED to its first rung:
        // two places claiming what the first press does is how they come to
        // disagree, and every surface reading `durationMs` today keeps working.
        if (steps !== undefined) {
          const errors = validateDurationSteps(steps, MIN_DURATION_MS, MAX_DURATION_MS);
          if (errors.length > 0) {
            return reply.status(400).send({
              error: "TimedCommandStepsInvalid",
              message: errors[0],
              details: errors,
            });
          }
          body.timedCommand = { ...body.timedCommand, durationMs: steps[0] };
        }
      }

      try {
        const equipment = equipmentManager.update(request.params.id, {
          name: body.name?.trim(),
          type: body.type,
          zoneId: body.zoneId,
          icon: body.icon,
          description: body.description,
          enabled: body.enabled,
          energyProfile: body.energyProfile,
          solarProfile: body.solarProfile,
          requireConfirmation: body.requireConfirmation,
          invertDirection: body.invertDirection,
          trackOrderOutcome: body.trackOrderOutcome,
          meteringParentId: body.meteringParentId,
          separateSupply: body.separateSupply,
          localProduction: body.localProduction,
          family: body.family,
          plugInHybrid: body.plugInHybrid,
          usualVehicleId: body.usualVehicleId,
          timedCommand: body.timedCommand,
          cameraNotify: body.cameraNotify,
        });
        if (!equipment) {
          return reply.code(404).send({ error: "Equipment not found" });
        }
        return equipment;
      } catch (err) {
        return handleEquipmentError(reply, err);
      }
    },
  );

  // DELETE /api/v1/equipments/:id — Delete equipment
  app.delete<{ Params: { id: string } }>("/api/v1/equipments/:id", async (request, reply) => {
    try {
      equipmentManager.delete(request.params.id);
      return reply.code(204).send();
    } catch (err) {
      return handleEquipmentError(reply, err);
    }
  });

  // POST /api/v1/equipments/:id/orders/:alias — Execute equipment order
  app.post<{
    Params: { id: string; alias: string };
    Body: { value: unknown };
  }>("/api/v1/equipments/:id/orders/:alias", async (request, reply) => {
    const { value } = request.body ?? {};

    try {
      const userId = request.auth?.userId ?? "anonymous";
      const result = await equipmentManager.executeOrder(
        request.params.id,
        request.params.alias,
        value,
        { kind: "manual", userId },
      );
      if (!result.success) {
        return reply.code(502).send({ error: result.error });
      }
      return { success: true };
    } catch (err) {
      return handleEquipmentError(reply, err);
    }
  });

  // POST /api/v1/equipments/:id/intent — say what you want, the core picks the order (spec 239).
  // 200 for sent / noop / refused / failed (the body says which); 400 invalid body; 404 unknown equipment.
  app.post<{
    Params: { id: string };
    Body: { intent: EquipmentIntent; value?: number | string };
  }>(
    "/api/v1/equipments/:id/intent",
    { schema: { body: intentBodySchema } },
    async (request, reply) => {
      if (!intentService) {
        return reply.code(503).send({ error: "Intents are not available" });
      }
      const userId = request.auth?.userId ?? "anonymous";
      try {
        return await intentService.execute(
          request.params.id,
          request.body.intent,
          request.body.value,
          { kind: "manual", userId },
        );
      } catch (err) {
        return handleEquipmentError(reply, err);
      }
    },
  );

  // ============================================================
  // Timed action routes (spec 174)
  // ============================================================

  // POST /api/v1/equipments/:id/timed-action — act now, revert at the deadline.
  //
  // Arming an equipment that already carries the same action moves the deadline
  // and sends nothing (rule 3): the caller does not have to know which of the
  // two it is doing, and a user pressing "open" on an open gate gets the time
  // they asked for rather than a second manoeuvre.
  app.post<{
    Params: { id: string };
    Body?: { alias?: string; value?: unknown; revertValue?: unknown; durationMs?: number };
  }>(
    "/api/v1/equipments/:id/timed-action",
    { schema: { body: armTimedActionBodySchema } },
    async (request, reply) => {
      if (!timedActionManager) {
        return reply.code(503).send({ error: "Timed actions are not available" });
      }
      const userId = request.auth?.userId ?? "anonymous";
      // FR-13 — nothing named means "arm what this equipment is configured for".
      if (request.body?.alias === undefined) {
        try {
          const armed = await timedActionManager.armConfigured(request.params.id, {
            kind: "manual",
            userId,
          });
          // Spec 178 FR-5 — a press past the top rung gave the deadline up.
          // Said explicitly rather than as 204: a surface has to tell "the
          // window is gone because you asked" from a call that failed.
          return armed ?? { disarmed: true };
        } catch (err) {
          if (err instanceof TimedActionError) {
            return reply.code(err.statusCode).send({ error: err.message });
          }
          return handleEquipmentError(reply, err);
        }
      }
      // `dependentRequired` on the schema means an alias brings the other two
      // with it, so the narrowing here is a type formality, not a second check.
      const { alias, value, revertValue, durationMs = 0 } = request.body;
      try {
        const armed = await timedActionManager.arm(
          request.params.id,
          { alias, value, revertValue, durationMs },
          { kind: "manual", userId },
        );
        return armed ?? { disarmed: true };
      } catch (err) {
        if (err instanceof TimedActionError) {
          return reply.code(err.statusCode).send({ error: err.message });
        }
        return handleEquipmentError(reply, err);
      }
    },
  );

  // DELETE /api/v1/equipments/:id/timed-action — end the window early.
  //
  // ?revert=true sends the revert now ("I changed my mind"); the default drops
  // the deadline and sends nothing, which is what a caller who already put the
  // equipment back by hand wants.
  app.delete<{ Params: { id: string }; Querystring: { revert?: string } }>(
    "/api/v1/equipments/:id/timed-action",
    async (request, reply) => {
      if (!timedActionManager) {
        return reply.code(503).send({ error: "Timed actions are not available" });
      }
      const wantsRevert = request.query.revert === "true";
      try {
        const had = wantsRevert
          ? await timedActionManager.revertNow(request.params.id, "cancelled from the UI")
          : timedActionManager.disarm(request.params.id, "cancelled from the UI");
        if (!had) return reply.code(404).send({ error: "No timed action on this equipment" });
        return { success: true };
      } catch (err) {
        if (err instanceof TimedActionError) {
          return reply.code(err.statusCode).send({ error: err.message });
        }
        return handleEquipmentError(reply, err);
      }
    },
  );

  // ============================================================
  // DataBinding routes
  // ============================================================

  // POST /api/v1/equipments/:id/data-bindings — Add a DataBinding
  app.post<{
    Params: { id: string };
    Body: { deviceDataId: string; alias: string };
  }>(
    "/api/v1/equipments/:id/data-bindings",
    { schema: { body: addDataBindingBodySchema } },
    async (request, reply) => {
      const { deviceDataId, alias } = request.body;

      try {
        const binding = equipmentManager.addDataBinding(
          request.params.id,
          deviceDataId,
          alias.trim(),
        );
        return reply.code(201).send(binding);
      } catch (err) {
        return handleEquipmentError(reply, err);
      }
    },
  );

  // PATCH /api/v1/equipments/:id/data-bindings/:bindingId — What the reading measures (spec 245)
  app.patch<{
    Params: { id: string; bindingId: string };
    Body: { category: DataCategory | null };
  }>(
    "/api/v1/equipments/:id/data-bindings/:bindingId",
    { schema: { body: setDataBindingBodySchema } },
    async (request, reply) => {
      const { id, bindingId } = request.params;
      try {
        equipmentManager.setDataBindingCategory(id, bindingId, request.body.category);
        return reply.code(204).send();
      } catch (err) {
        return handleEquipmentError(reply, err);
      }
    },
  );

  // DELETE /api/v1/equipments/:id/data-bindings/:bindingId — Remove a DataBinding
  app.delete<{
    Params: { id: string; bindingId: string };
  }>("/api/v1/equipments/:id/data-bindings/:bindingId", async (request, reply) => {
    try {
      equipmentManager.removeDataBinding(request.params.id, request.params.bindingId);
      return reply.code(204).send();
    } catch (err) {
      return handleEquipmentError(reply, err);
    }
  });

  // ============================================================
  // OrderBinding routes
  // ============================================================

  // POST /api/v1/equipments/:id/order-bindings — Add an OrderBinding
  app.post<{
    Params: { id: string };
    Body: { deviceOrderId: string; alias: string };
  }>(
    "/api/v1/equipments/:id/order-bindings",
    { schema: { body: addOrderBindingBodySchema } },
    async (request, reply) => {
      const { deviceOrderId, alias } = request.body;

      try {
        const binding = equipmentManager.addOrderBinding(
          request.params.id,
          deviceOrderId,
          alias.trim(),
        );
        return reply.code(201).send(binding);
      } catch (err) {
        return handleEquipmentError(reply, err);
      }
    },
  );

  // DELETE /api/v1/equipments/:id/order-bindings/:bindingId — Remove an OrderBinding
  app.delete<{
    Params: { id: string; bindingId: string };
  }>("/api/v1/equipments/:id/order-bindings/:bindingId", async (request, reply) => {
    try {
      equipmentManager.removeOrderBinding(request.params.id, request.params.bindingId);
      return reply.code(204).send();
    } catch (err) {
      return handleEquipmentError(reply, err);
    }
  });
}

function handleEquipmentError(
  reply: { code: (c: number) => { send: (b: unknown) => unknown } },
  err: unknown,
) {
  if (err instanceof EquipmentError) {
    return reply.code(err.status).send({ error: err.message });
  }
  throw err;
}
