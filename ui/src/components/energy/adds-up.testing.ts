/** Test helpers: what is written under a total adds up to it, within what the
 *  rounding of each figure hides. */

/** A repeatable random generator in [0, 1). */
export function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return s / 2_147_483_648;
  };
}

export interface Stated {
  value: number;
  /** Half of the last digit written. */
  error: number;
  unit: "Wh" | "%";
}

export const exact = (value: number, error = 0): Stated => ({ value, error, unit: "Wh" });

/** The first figure of a French text, kWh turned into Wh. */
export function stated(text: string): Stated {
  const m = /([\d\u202f\u00a0 ]*\d)(?:,(\d+))?[\u202f\u00a0 ]*(kWh|MWh|Wh|%)/.exec(text);
  if (!m) throw new Error(`no figure in "${text}"`);
  const scale = { Wh: 1, kWh: 1000, MWh: 1_000_000, "%": 1 }[m[3] as "Wh"];
  const digits = m[2] ?? "";
  return {
    value: Number(`${m[1].replace(/\D/g, "")}.${digits || 0}`) * scale,
    error: 0.5 * 10 ** -digits.length * scale,
    unit: m[3] === "%" ? "%" : "Wh",
  };
}
