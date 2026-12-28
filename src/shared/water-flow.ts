/** The flow of a valve: by its category, else by its name when a plugin says `generic`. */
export function waterFlowReading<T extends { alias: string; category: string }>(
  bindings: readonly T[],
): T | undefined {
  return (
    bindings.find((b) => b.category === "water_flow") ?? bindings.find((b) => b.alias === "flow")
  );
}
