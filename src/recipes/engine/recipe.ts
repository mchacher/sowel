import type { EventBus } from "../../core/event-bus.js";
import type { Logger } from "../../core/logger.js";
import type { EquipmentManager } from "../../equipments/equipment-manager.js";
import type { ZoneManager } from "../../zones/zone-manager.js";
import type { ZoneAggregator } from "../../zones/zone-aggregator.js";
import type {
  RecipeSlotDef,
  RecipeActionDef,
  RecipeLangPack,
  RecipeHelpers,
  RecipeStopReason,
} from "../../shared/types.js";
import type { RecipeStateStore } from "./recipe-state-store.js";

// ============================================================
// RecipeContext — injected into each recipe instance
// ============================================================

export interface RecipeContext {
  eventBus: EventBus;
  equipmentManager: EquipmentManager;
  zoneManager: ZoneManager;
  zoneAggregator: ZoneAggregator;
  logger: Logger;
  state: RecipeStateStore;
  log: (message: string, level?: "info" | "warn" | "error") => void;
  helpers: RecipeHelpers;
  /**
   * Dispatch an order pre-attributed to this recipe instance (spec 101).
   * Prefer this over `equipmentManager.executeOrder` to populate the Activity feed.
   */
  dispatchOrder: (
    equipmentId: string,
    alias: string,
    value: unknown,
  ) => Promise<{ success: boolean; error?: string }>;
}

// ============================================================
// Recipe — abstract base class for all recipes
// ============================================================

export abstract class Recipe {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly description: string;
  abstract readonly slots: RecipeSlotDef[];
  readonly actions: RecipeActionDef[] = [];
  readonly i18n: Record<string, RecipeLangPack> = {};

  /**
   * Validate params before starting. Throw if invalid.
   */
  abstract validate(params: Record<string, unknown>, ctx: RecipeContext): void;

  /**
   * Start the recipe instance. Subscribe to events, set up timers.
   */
  abstract start(params: Record<string, unknown>, ctx: RecipeContext): void;

  /**
   * Stop the recipe instance. Unsubscribe events, clear timers.
   * Must be idempotent. `reason` tells why (see RecipeStopReason); recipes
   * written before it existed simply ignore it.
   */
  abstract stop(reason?: RecipeStopReason): void;

  /**
   * Handle an action sent from UI or mode impact.
   * Override in subclasses to support recipe-specific actions.
   */
  onAction(_action: string, _payload?: Record<string, unknown>): void {
    // Default: no-op
  }
}
