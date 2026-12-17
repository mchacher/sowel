import type Database from "better-sqlite3";
import type { EventBus } from "../core/event-bus.js";
import type {
  Equipment,
  EquipmentWithDetails,
  MatterExposableType,
  MatterExposureView,
} from "../shared/types.js";
import { annexNameOf } from "../shared/annex-ownership.js";
import { isEligible, isMatterExposableType } from "./order-values.js";

// ============================================================
// Spec 236 (FR3) — which equipments the Matter bridge exposes, and under what
// name. The rules (eligibility, voice name, 32-byte limit, collisions) are pure
// functions; the SQLite access and the refusals sit in the class below.
// ============================================================

/** Matter's `NodeLabel` limit, in bytes of UTF-8. */
export const MAX_VOICE_NAME_BYTES = 32;

/** A refusal of an exposure change, with the HTTP status the route answers. */
export class MatterExposureError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 422,
    readonly conflict?: { conflictEquipmentId: string; conflictName: string },
  ) {
    super(message);
    this.name = "MatterExposureError";
  }
}

export function utf8Length(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** The longest prefix of `text` that fits `maxBytes`, cut on a character boundary. */
export function truncateUtf8(text: string, maxBytes: number): string {
  if (utf8Length(text) <= maxBytes) return text;
  let out = "";
  let bytes = 0;
  for (const char of text) {
    const size = utf8Length(char);
    if (bytes + size > maxBytes) break;
    out += char;
    bytes += size;
  }
  return out;
}

/** The voice name as stored: trimmed, empty meaning "use the equipment name" (null). */
export function normalizeVoiceName(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * The name a voice assistant hears. A voice name is used as given (a longer one
 * is refused before it gets here); an equipment name is cut to fit.
 */
export function effectiveName(
  equipmentName: string,
  voiceName: string | null,
): { name: string; truncated: boolean } {
  const base = voiceName ?? equipmentName.trim();
  const name = truncateUtf8(base, MAX_VOICE_NAME_BYTES);
  return { name, truncated: name !== base };
}

/** Case- and accent-insensitive form two names are compared by. */
export function collisionKey(name: string): string {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

interface ExposureRow {
  equipment_id: string;
  exposed: number;
  voice_name: string | null;
}

/** What the store needs of the equipment manager (a structural subset, for tests). */
export interface ExposureEquipmentSource {
  getAll(): Equipment[];
  getById(id: string): Equipment | null;
  getByIdWithDetails(id: string): EquipmentWithDetails | null;
}

export interface ExposureZoneSource {
  getById(id: string): { name: string } | null;
}

export class MatterExposureStore {
  constructor(
    private readonly db: Database.Database,
    private readonly equipments: ExposureEquipmentSource,
    private readonly zones: ExposureZoneSource,
    private readonly eventBus?: Pick<EventBus, "emit">,
  ) {}

  private getRow(equipmentId: string): ExposureRow | undefined {
    return this.db
      .prepare(
        "SELECT equipment_id, exposed, voice_name FROM matter_exposures WHERE equipment_id = ?",
      )
      .get(equipmentId) as ExposureRow | undefined;
  }

  private allRows(): ExposureRow[] {
    return this.db
      .prepare("SELECT equipment_id, exposed, voice_name FROM matter_exposures")
      .all() as ExposureRow[];
  }

  /** Cheap check for event handlers: is there an "exposed" row for this equipment? */
  isExposedRow(equipmentId: string): boolean {
    return this.getRow(equipmentId)?.exposed === 1;
  }

  /** Equipment ids the bridge exposes now: exposed, enabled and still eligible. */
  activeEquipmentIds(): string[] {
    const ids: string[] = [];
    for (const row of this.allRows()) {
      if (row.exposed !== 1) continue;
      const eq = this.equipments.getByIdWithDetails(row.equipment_id);
      if (eq && this.isEligibleEquipment(eq)) ids.push(row.equipment_id);
    }
    return ids;
  }

  isEligibleEquipment(eq: EquipmentWithDetails): boolean {
    return (
      eq.enabled &&
      isMatterExposableType(eq.type) &&
      isEligible(eq.type, eq.orderBindings, eq.dataBindings)
    );
  }

  /** The view of one equipment, or null when it does not exist or is not of an exposable type. */
  view(equipmentId: string): MatterExposureView | null {
    const eq = this.equipments.getByIdWithDetails(equipmentId);
    if (!eq || !isMatterExposableType(eq.type)) return null;
    return this.buildView(eq, this.getRow(equipmentId), this.collisionIndex());
  }

  /**
   * Every equipment the admin can expose (eligible), plus those that stay
   * exposed but stopped being eligible (shown as "not eligible").
   */
  listViews(): MatterExposureView[] {
    const index = this.collisionIndex();
    const views: MatterExposureView[] = [];
    for (const equipment of this.equipments.getAll()) {
      if (!isMatterExposableType(equipment.type)) continue;
      const eq = this.equipments.getByIdWithDetails(equipment.id);
      if (!eq) continue;
      const row = this.getRow(eq.id);
      if (!this.isEligibleEquipment(eq) && row?.exposed !== 1) continue;
      views.push(this.buildView(eq, row, index));
    }
    return views;
  }

  /**
   * Expose or hide an equipment and set its voice name. Refuses a voice name
   * over 32 bytes (400), an unknown equipment (404), another exposed equipment
   * already answering to the same name (409), an equipment the bridge cannot
   * drive (422).
   */
  set(
    equipmentId: string,
    input: { exposed: boolean; voiceName: string | null | undefined },
  ): MatterExposureView {
    const eq = this.equipments.getByIdWithDetails(equipmentId);
    if (!eq) throw new MatterExposureError("Equipment not found", 404);
    const existing = this.getRow(equipmentId);
    if (!this.isEligibleEquipment(eq) && (input.exposed || !existing)) {
      throw new MatterExposureError("This equipment cannot be exposed to voice assistants", 422);
    }

    const voiceName = normalizeVoiceName(input.voiceName);
    if (voiceName !== null && utf8Length(voiceName) > MAX_VOICE_NAME_BYTES) {
      throw new MatterExposureError(
        `The voice name is too long: at most ${MAX_VOICE_NAME_BYTES} bytes (accented characters count twice)`,
        400,
      );
    }

    if (input.exposed) {
      const mine = collisionKey(effectiveName(eq.name, voiceName).name);
      const other = this.activeNames(equipmentId).find((o) => o.key === mine);
      if (other) {
        throw new MatterExposureError(
          `The name "${effectiveName(eq.name, voiceName).name}" is already used by "${other.equipmentName}"`,
          409,
          { conflictEquipmentId: other.equipmentId, conflictName: other.equipmentName },
        );
      }
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO matter_exposures (equipment_id, exposed, voice_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(equipment_id) DO UPDATE SET
           exposed = excluded.exposed, voice_name = excluded.voice_name, updated_at = excluded.updated_at`,
      )
      .run(equipmentId, input.exposed ? 1 : 0, voiceName, now, now);

    this.eventBus?.emit({ type: "matter.exposure.changed", equipmentId });
    return this.view(equipmentId) as MatterExposureView;
  }

  /** The effective name an exposed, eligible equipment answers to now, keyed for comparison. */
  private activeNames(
    exceptId?: string,
  ): { key: string; equipmentId: string; equipmentName: string }[] {
    const out: { key: string; equipmentId: string; equipmentName: string }[] = [];
    for (const row of this.allRows()) {
      if (row.exposed !== 1 || row.equipment_id === exceptId) continue;
      const eq = this.equipments.getByIdWithDetails(row.equipment_id);
      if (!eq || !this.isEligibleEquipment(eq)) continue;
      out.push({
        key: collisionKey(effectiveName(eq.name, row.voice_name).name),
        equipmentId: eq.id,
        equipmentName: eq.name,
      });
    }
    return out;
  }

  /** Effective-name key to the equipments exposed under it (to flag a collision after a rename). */
  private collisionIndex(): Map<string, { equipmentId: string; equipmentName: string }[]> {
    const index = new Map<string, { equipmentId: string; equipmentName: string }[]>();
    for (const entry of this.activeNames()) {
      const list = index.get(entry.key) ?? [];
      list.push(entry);
      index.set(entry.key, list);
    }
    return index;
  }

  private buildView(
    eq: EquipmentWithDetails,
    row: ExposureRow | undefined,
    index: Map<string, { equipmentId: string; equipmentName: string }[]>,
  ): MatterExposureView {
    const voiceName = row?.voice_name ?? null;
    const { name, truncated } = effectiveName(eq.name, voiceName);
    const exposed = row?.exposed === 1;
    const eligible = this.isEligibleEquipment(eq);
    const other = exposed
      ? (index.get(collisionKey(name)) ?? []).find((o) => o.equipmentId !== eq.id)
      : undefined;
    return {
      equipmentId: eq.id,
      equipmentName: eq.name,
      zoneName: this.zones.getById(eq.zoneId)?.name ?? "",
      type: eq.type as MatterExposableType,
      ...(eq.annexId && { annexName: annexNameOf(this.db, eq.annexId) }),
      // Voice can open a gate that asks no confirmation (FR6): say so.
      ...(eq.type === "gate" &&
        !eq.requireConfirmation && { warning: "gate_unconfirmed_voice" as const }),
      exposed,
      voiceName,
      effectiveName: name,
      truncated,
      eligible,
      reachable: eq.status !== "offline",
      ...(other && { collisionWith: other.equipmentName }),
    };
  }
}
