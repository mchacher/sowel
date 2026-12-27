/**
 * Spec 258: the energy repair scripts know two meters, the grid and the sun.
 * In a home with a battery they would write a consumption that counts its charge
 * and forgets its discharge, over good data. They refuse to run instead.
 */
interface Db {
  prepare(sql: string): { get(): unknown };
}

/** Why a repair script must not run on this database, null when it may. */
export function homeBatteryRefusal(db: Db): string | null {
  const battery = db.prepare("SELECT name FROM equipments WHERE type = 'home_battery'").get() as
    | { name: string }
    | undefined;
  if (!battery) return null;
  return (
    `This home has a battery ("${battery.name}"). This script does not know batteries: ` +
    "it would overwrite right figures with wrong ones. Nothing was changed."
  );
}

/** Stop the script when the home has a battery, enabled or not. */
export function refuseWithHomeBattery(db: Db): void {
  const refusal = homeBatteryRefusal(db);
  if (!refusal) return;
  console.error(refusal);
  process.exit(1);
}
