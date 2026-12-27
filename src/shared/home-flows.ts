/**
 * Spec 258, FR2: who feeds what in a house with a battery. Unit-free (W or Wh).
 * `battery` is signed, positive while charging. The house takes the sun first,
 * then the battery, then the grid; the battery takes the sun left over, then
 * the grid. With `battery` = 0 this is the split used before the battery.
 */
export interface HomeFlowsInput {
  grid: number;
  solar: number;
  battery: number;
}

export interface HomeFlows {
  house: number;
  solarToHouse: number;
  solarToBattery: number;
  solarToGrid: number;
  batteryToGrid: number;
  gridToHouse: number;
  gridToBattery: number;
  batteryToHouse: number;
}

export function splitHomeFlows({ grid, solar: read, battery }: HomeFlowsInput): HomeFlows {
  // An inverter on standby draws a few watts: that is not production.
  const solar = Math.max(0, read);
  const injection = Math.max(0, -grid);
  const charge = Math.max(0, battery);
  const discharge = Math.max(0, -battery);
  const house = Math.max(0, grid + solar - battery);
  const solarUsable = Math.max(0, solar - injection);
  const solarToHouse = Math.min(solarUsable, house);
  const solarToBattery = Math.min(charge, solarUsable - solarToHouse);
  const batteryToHouse = Math.min(discharge, house - solarToHouse);
  const gridToHouse = house - solarToHouse - batteryToHouse;
  const batteryToGrid = Math.min(discharge - batteryToHouse, Math.max(0, injection - solar));
  return {
    house,
    solarToHouse,
    solarToBattery,
    solarToGrid: injection - batteryToGrid,
    batteryToGrid,
    gridToHouse,
    // Never more than what was bought: two meters that disagree must not bill energy twice.
    gridToBattery: Math.min(charge - solarToBattery, Math.max(0, Math.max(0, grid) - gridToHouse)),
    batteryToHouse,
  };
}
