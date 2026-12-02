import { describe, it, expect } from "vitest";
import { isPrivateIpv4, normalizeAnnexAddress } from "./annex-address.js";

// Spec 230 (FR2) — the addresses Sowel accepts for a box: what the box's own
// `Host` rule accepts, over plain http.

describe("normalizeAnnexAddress", () => {
  it.each([
    ["192.168.1.42", "http://192.168.1.42"],
    ["http://192.168.1.42", "http://192.168.1.42"],
    ["http://192.168.1.42/", "http://192.168.1.42"],
    ["http://10.0.0.5:8080", "http://10.0.0.5:8080"],
    ["http://172.20.3.4", "http://172.20.3.4"],
    ["http://127.0.0.1:8080", "http://127.0.0.1:8080"],
    ["http://localhost:8080", "http://localhost:8080"],
    ["http://solite-b5a42c.lan", "http://solite-b5a42c.lan"],
    ["solite-b5a42c", "http://solite-b5a42c"],
    ["HTTP://SOLITE-B5A42C.LOCAL", "http://solite-b5a42c.local"],
    ["http://solite-b5a42c.home.arpa", "http://solite-b5a42c.home.arpa"],
    ["  http://192.168.1.42  ", "http://192.168.1.42"],
  ])("accepts %s as %s", (input, stored) => {
    expect(normalizeAnnexAddress(input)).toBe(stored);
  });

  it.each([
    "https://192.168.1.42",
    "http://8.8.8.8",
    "http://172.32.0.1",
    "http://192.169.1.1",
    "http://example.org",
    "http://solite-b5a42c.example.org",
    "http://solite-zzzzzz",
    "http://192.168.1.42/api",
    "http://192.168.1.42/?x=1",
    "http://192.168.1.42#x",
    "http://user:pass@192.168.1.42",
    "http://user@192.168.1.42",
    "ftp://192.168.1.42",
    "http://[::1]:8080",
    "http://192.168.1",
    "http://192.168.1.420",
    "",
    "   ",
  ])("refuses %s", (input) => {
    expect(normalizeAnnexAddress(input)).toBeNull();
  });
});

describe("isPrivateIpv4", () => {
  it("is the box's rule: 10/8, 172.16/12, 192.168/16, 127/8", () => {
    expect(
      ["10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.1", "127.0.0.1"].every(isPrivateIpv4),
    ).toBe(true);
    expect(["172.15.0.1", "11.0.0.1", "192.167.1.1", "1.2.3", "a.b.c.d"].some(isPrivateIpv4)).toBe(
      false,
    );
  });
});
