import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  MAX_VOICE_NAME_BYTES,
  MatterExposureError,
  collisionKey,
  effectiveName,
  normalizeVoiceName,
  truncateUtf8,
  utf8Length,
} from "./matter-exposure-store.js";
import { createMatterHarness, type MatterHarness } from "../test-helpers/matter.js";

let h: MatterHarness;
beforeEach(() => {
  h = createMatterHarness();
});
afterEach(() => h.close());

function refusal(fn: () => unknown): MatterExposureError {
  try {
    fn();
  } catch (err) {
    if (err instanceof MatterExposureError) return err;
    throw err;
  }
  throw new Error("expected a refusal");
}

describe("matter-exposure-store: pure rules (spec 236 FR3)", () => {
  it("a voice name of spaces is stored as null and the equipment name is used", () => {
    expect(normalizeVoiceName("   ")).toBeNull();
    expect(normalizeVoiceName("")).toBeNull();
    expect(normalizeVoiceName(null)).toBeNull();
    expect(normalizeVoiceName("  Chambre  ")).toBe("Chambre");
    expect(effectiveName("Salon", null)).toEqual({ name: "Salon", truncated: false });
  });

  it("counts UTF-8 bytes: an accented character is two", () => {
    expect(utf8Length("é")).toBe(2);
    expect(utf8Length("é".repeat(16))).toBe(32);
    expect(utf8Length("é".repeat(17))).toBe(34);
  });

  it("cuts a default name on a character boundary, never inside one", () => {
    const long = "é".repeat(20);
    const cut = truncateUtf8(long, MAX_VOICE_NAME_BYTES);
    expect(cut).toBe("é".repeat(16));
    expect(utf8Length(cut)).toBeLessThanOrEqual(MAX_VOICE_NAME_BYTES);
    expect(effectiveName(long, null)).toEqual({ name: "é".repeat(16), truncated: true });
    // A 4-byte emoji that would straddle the limit is dropped whole.
    expect(truncateUtf8("a".repeat(30) + "😀", 32)).toBe("a".repeat(30));
  });

  it("compares names without case, accents or extra spaces", () => {
    expect(collisionKey("Ma chambre")).toBe(collisionKey("ma  Chambre"));
    expect(collisionKey("Lampes")).toBe(collisionKey("Lampés"));
    expect(collisionKey("Lampe 1")).not.toBe(collisionKey("Lampe 2"));
  });
});

describe("matter-exposure-store (spec 236 FR3)", () => {
  it("hides everything by default: no row, not exposed", () => {
    const { equipmentId } = h.seedLight("Lampe");
    const view = h.store.view(equipmentId)!;
    expect(view).toMatchObject({
      exposed: false,
      voiceName: null,
      effectiveName: "Lampe",
      eligible: true,
    });
    expect(h.store.activeEquipmentIds()).toEqual([]);
  });

  it("stores the voice name trimmed, and a blank one as null", () => {
    const { equipmentId } = h.seedLight("Lampe");
    expect(h.store.set(equipmentId, { exposed: true, voiceName: "  Ma chambre " })).toMatchObject({
      voiceName: "Ma chambre",
      effectiveName: "Ma chambre",
      exposed: true,
    });
    expect(h.store.set(equipmentId, { exposed: true, voiceName: "   " })).toMatchObject({
      voiceName: null,
      effectiveName: "Lampe",
    });
  });

  it("refuses a voice name over 32 bytes (400)", () => {
    const { equipmentId } = h.seedLight("Lampe");
    const err = refusal(() =>
      h.store.set(equipmentId, { exposed: true, voiceName: "é".repeat(17) }),
    );
    expect(err.status).toBe(400);
    expect(h.store.set(equipmentId, { exposed: true, voiceName: "é".repeat(16) }).voiceName).toBe(
      "é".repeat(16),
    );
  });

  it("truncates a default name over 32 bytes and says so", () => {
    const { equipmentId } = h.seedLight("é".repeat(20));
    expect(h.store.view(equipmentId)).toMatchObject({
      effectiveName: "é".repeat(16),
      truncated: true,
    });
  });

  it("refuses a second exposed equipment with the same name, naming the first (409)", () => {
    const a = h.seedLight("Ma chambre");
    const b = h.seedLight("Autre");
    h.store.set(a.equipmentId, { exposed: true, voiceName: null });
    const err = refusal(() =>
      h.store.set(b.equipmentId, { exposed: true, voiceName: "ma Chambre" }),
    );
    expect(err.status).toBe(409);
    expect(err.conflict).toEqual({
      conflictEquipmentId: a.equipmentId,
      conflictName: "Ma chambre",
    });
    // Accents do not make a name different.
    const c = h.seedLight("Lampes");
    const d = h.seedLight("Autre 2");
    h.store.set(c.equipmentId, { exposed: true, voiceName: null });
    expect(
      refusal(() => h.store.set(d.equipmentId, { exposed: true, voiceName: "Lampés" })).status,
    ).toBe(409);
    // A hidden equipment does not hold a name.
    expect(h.store.set(d.equipmentId, { exposed: false, voiceName: "Lampés" }).exposed).toBe(false);
  });

  it("an equipment may keep its own name when it is saved again", () => {
    const a = h.seedLight("Salon");
    h.store.set(a.equipmentId, { exposed: true, voiceName: null });
    expect(h.store.set(a.equipmentId, { exposed: true, voiceName: "Salon" }).exposed).toBe(true);
  });

  it("flags a collision that appears after a rename, without renaming anything", () => {
    const a = h.seedLight("Salon");
    const b = h.seedLight("Cuisine");
    h.store.set(a.equipmentId, { exposed: true, voiceName: null });
    h.store.set(b.equipmentId, { exposed: true, voiceName: null });
    h.equipments.update(b.equipmentId, { name: "salon" });
    expect(h.store.view(b.equipmentId)).toMatchObject({ exposed: true, collisionWith: "Salon" });
  });

  it("refuses an equipment the bridge cannot drive (422): a thermostat, a gate without sensor, a shutter without move order", () => {
    const thermostat = h.equipments.create({
      name: "Thermo",
      type: "thermostat",
      zoneId: h.zoneId,
    });
    expect(
      refusal(() => h.store.set(thermostat.id, { exposed: true, voiceName: null })).status,
    ).toBe(422);
    const gate = h.seedGate("Portail", { sensor: false });
    expect(
      refusal(() => h.store.set(gate.equipmentId, { exposed: true, voiceName: null })).status,
    ).toBe(422);
    const bare = h.equipments.create({ name: "Volet nu", type: "shutter", zoneId: h.zoneId });
    expect(refusal(() => h.store.set(bare.id, { exposed: true, voiceName: null })).status).toBe(
      422,
    );
  });

  it("refuses an unknown equipment (404)", () => {
    expect(refusal(() => h.store.set("nope", { exposed: true, voiceName: null })).status).toBe(404);
  });

  it("a Solite equipment is exposable, and its voice name is stored in Sowel", () => {
    const { equipmentId } = h.seedLight("Lampe du garage");
    h.makeAnnex(equipmentId, "Garage box");
    const view = h.store.set(equipmentId, { exposed: true, voiceName: "Garage" });
    expect(view).toMatchObject({ exposed: true, voiceName: "Garage", annexName: "Garage box" });
    const row = h.db
      .prepare("SELECT voice_name FROM matter_exposures WHERE equipment_id = ?")
      .get(equipmentId) as { voice_name: string };
    expect(row.voice_name).toBe("Garage");
  });

  it("an exposed gate carries the unconfirmed-voice warning, until confirmation is required", () => {
    const { equipmentId } = h.seedGate("Portail");
    expect(h.store.set(equipmentId, { exposed: true, voiceName: null }).warning).toBe(
      "gate_unconfirmed_voice",
    );
    h.equipments.update(equipmentId, { requireConfirmation: true });
    expect(h.store.view(equipmentId)?.warning).toBeUndefined();
  });

  it("lists every eligible equipment, and keeps an exposed one that stopped being eligible", () => {
    const light = h.seedLight("Lampe");
    h.equipments.create({ name: "Thermo", type: "thermostat", zoneId: h.zoneId });
    const kept = h.seedLight("Prise", { type: "switch" });
    h.store.set(kept.equipmentId, { exposed: true, voiceName: null });
    h.equipments.update(kept.equipmentId, { enabled: false });
    const views = h.store.listViews();
    expect(views.map((v) => v.equipmentId).sort()).toEqual(
      [light.equipmentId, kept.equipmentId].sort(),
    );
    expect(views.find((v) => v.equipmentId === kept.equipmentId)).toMatchObject({
      exposed: true,
      eligible: false,
    });
    expect(h.store.activeEquipmentIds()).toEqual([]);
  });

  it("lets an exposed equipment that stopped being eligible be hidden, but not exposed again", () => {
    const { equipmentId } = h.seedLight("Prise", { type: "switch" });
    h.store.set(equipmentId, { exposed: true, voiceName: null });
    h.equipments.update(equipmentId, { enabled: false });
    expect(() => h.store.set(equipmentId, { exposed: true, voiceName: null })).toThrow(
      expect.objectContaining({ status: 422 }),
    );
    expect(h.store.set(equipmentId, { exposed: false, voiceName: null })).toMatchObject({
      exposed: false,
      eligible: false,
    });
    // Hidden and ineligible: it drops out of the list.
    expect(h.store.listViews().map((v) => v.equipmentId)).not.toContain(equipmentId);
  });

  it("emits matter.exposure.changed and cascades with the equipment", () => {
    const { equipmentId } = h.seedLight("Lampe");
    h.store.set(equipmentId, { exposed: true, voiceName: null });
    expect(h.events.some((e) => e.type === "matter.exposure.changed")).toBe(true);
    h.equipments.delete(equipmentId);
    const count = h.db.prepare("SELECT COUNT(*) AS n FROM matter_exposures").get() as { n: number };
    expect(count.n).toBe(0);
  });
});
