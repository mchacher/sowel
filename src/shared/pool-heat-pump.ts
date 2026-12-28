// ============================================================
// What a pool heat pump is (spec 271)
//
// Its categories are a thermostat's and a tank's: what tells it apart is that
// it drives water to a setpoint and measures no room. Pure, bundled by the UI.
// ============================================================

interface Point {
  category?: string | null;
}

export function isPoolHeatPumpDevice(data: readonly Point[], orders: readonly Point[]): boolean {
  const reads = (category: string) => data.some((d) => d.category === category);
  return (
    reads("temperature_water") &&
    !reads("temperature") &&
    (reads("setpoint") || orders.some((o) => o.category === "set_setpoint"))
  );
}
