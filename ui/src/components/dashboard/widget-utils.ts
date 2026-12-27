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
  ].includes(equipmentType);
}
