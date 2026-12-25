import { describe, expect, it } from "vitest";
import { formerPath } from "./paths";
import { isPrivateIPv4 } from "./lan-address";

describe("formerPath (spec 243, FR1)", () => {
  it.each([
    ["/integrations", "", "/connections"],
    ["/settings/integrations", "", "/connections"],
    ["/plugins", "", "/connections"],
    ["/services", "", "/connections"],
    ["/services/abc-1", "", "/connections/services/abc-1"],
    ["/integrations", "?open=netatmo", "/connections/netatmo"],
    // A maker's site that sends back to the address it was given before the update.
    [
      "/integrations",
      "?plugin=some&oauth_error=access_denied",
      "/connections/some?oauth_error=access_denied",
    ],
    ["/integrations", "?plugin=..%2Fusers", "/connections/..%2Fusers"],
  ])("%s%s leads to %s", (path, search, expected) => {
    expect(formerPath(path, search)).toBe(expected);
  });
});

describe("isPrivateIPv4", () => {
  it.each(["10.0.0.4", "172.16.0.1", "172.31.255.1", "192.168.1.20"])("takes %s", (host) =>
    expect(isPrivateIPv4(host)).toBe(true),
  );
  it.each([
    "localhost",
    "sowel.example.org",
    "8.8.8.8",
    "172.32.0.1",
    "127.0.0.1",
    "192.168.1",
    "192.168.1.300",
    "192.168..1",
    "",
  ])("refuses %s", (host) => expect(isPrivateIPv4(host)).toBe(false));
});
