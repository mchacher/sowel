import type { EquipmentWithDetails } from "../../types";
import { mediaPlayerHasPanel } from "../../lib/media-player-contract";
import { isMeteringPlug } from "../../lib/metering";

/** Does this equipment type need a detail bottom sheet on mobile? */
export function needsDetailSheet(equipmentType: string): boolean {
  return [
    "light_dimmable",
    "light_color",
    "shutter",
    "awning",
    // Spec 190 — a door has the shutter sheet (state, buttons, optional slider).
    "door",
    // Spec 257 — and a window.
    "window",
    "pool_cover",
    "thermostat",
    "pool_heat_pump",
    "heater",
    // Spec 153 — VMC has a 3-way OFF/V1/V2 selector, not a single toggle.
    "vmc",
    // Spec 182 — starting a charge is not a light switch: a tap opens the
    // sheet (start/stop, current), never toggles on the spot.
    "ev_charger",
    // Spec 183 — a car's sheet holds its battery, wake and charge limit.
    "electric_vehicle",
    // Its sheet holds the picture, the live view and the monitoring switch.
    "camera",
    // Spec 272: what they report beyond the tile.
    "home_battery",
    "main_energy_meter",
    "energy_production_meter",
    "energy_meter",
  ].includes(equipmentType);
}

/**
 * Whether the tile of an on/off equipment opens a panel instead of switching: a
 * plug that measures (spec 255: a tap meant to look must not cut what it feeds),
 * a media player with more than its on/off button (spec 256).
 */
export function tileOpensPanel(equipment: EquipmentWithDetails): boolean {
  return (
    isMeteringPlug(equipment) ||
    (equipment.type === "media_player" && mediaPlayerHasPanel(equipment.orderBindings))
  );
}
