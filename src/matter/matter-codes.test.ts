import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  generateCodes,
  isValidDiscriminator,
  isValidPasscode,
  loadOrCreateCodes,
  qrSvg,
  writeNewCodes,
} from "./matter-codes.js";

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sowel-matter-codes-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("matter-codes (spec 236 FR1)", () => {
  it("generates a passcode in range, never an invalid one, and a 12-bit discriminator", () => {
    for (let i = 0; i < 500; i++) {
      const { passcode, discriminator } = generateCodes();
      expect(isValidPasscode(passcode)).toBe(true);
      expect(passcode).not.toBe(20202021);
      expect(passcode).toBeGreaterThanOrEqual(1);
      expect(passcode).toBeLessThanOrEqual(99999998);
      expect(isValidDiscriminator(discriminator)).toBe(true);
    }
  });

  it("refuses the passcodes the Matter specification lists as invalid", () => {
    for (const bad of [0, 11111111, 22222222, 99999999, 12345678, 87654321, 100000000, -4, 1.5]) {
      expect(isValidPasscode(bad)).toBe(false);
    }
    expect(isValidPasscode(20202021)).toBe(true);
    expect(isValidDiscriminator(4096)).toBe(false);
    expect(isValidDiscriminator(-1)).toBe(false);
  });

  it("keeps the same codes across reads, until a reset draws new ones", () => {
    const dir = tempDir();
    const first = loadOrCreateCodes(dir);
    expect(loadOrCreateCodes(dir)).toEqual(first);
    const second = writeNewCodes(dir);
    expect(loadOrCreateCodes(dir)).toEqual(second);
    expect(isValidPasscode(second.passcode)).toBe(true);
  });

  it("draws new codes when the file is damaged", () => {
    const dir = tempDir();
    loadOrCreateCodes(dir);
    writeFileSync(join(dir, "sowel-codes.json"), "{not json");
    const codes = loadOrCreateCodes(dir);
    expect(isValidPasscode(codes.passcode)).toBe(true);
    expect(loadOrCreateCodes(dir)).toEqual(codes);
  });

  it("draws the QR as a self-contained SVG (no external resource)", async () => {
    const svg = await qrSvg("MT:Y.K9042C00KA0648G00");
    expect(svg.startsWith("<svg")).toBe(true);
    const urls = svg.split(/["'\s]/).filter((t) => t.includes("://"));
    expect(urls.every((u) => new URL(u).host === "www.w3.org")).toBe(true);
    expect(svg).not.toContain("<image");
  });
});
