import { describe, expect, it } from "vitest";
import type { ServiceCatalogEntry } from "../../src/shared/types.js";
import { movedEntry, moveInFile, newerVersion, nextEntryVersion } from "./upstream.js";

describe("the newest version of a service's program (spec 238)", () => {
  it("compares numbers, not text", () => {
    expect(newerVersion(["2.9.2", "2.14.4", "2.15.0", "2.15.10", "2.15.9"], "2.14.4")).toBe(
      "2.15.10",
    );
  });
  it("ignores moving, development and variant tags", () => {
    const tags = ["latest", "latest-dev", "3", "3.0", "3.0.0-rc.1", "3.0.0-alpine", "2.14.4"];
    expect(newerVersion(tags, "2.14.4")).toBeNull();
  });
  it("never goes back to an older version", () => {
    expect(newerVersion(["2.14.3", "2.14.4", "1.6.15"], "2.14.4")).toBeNull();
  });
  it("follows an image whose tags carry a suffix, and that one only", () => {
    const tags = ["2.1.4-alpine", "2.1.5-alpine", "2.0.23", "2.2.0-openssl", "2.3.0"];
    expect(newerVersion(tags, "2.1.4", "-alpine")).toBe("2.1.5");
  });
  it("fails rather than say up to date when the current version has no tag", () => {
    expect(() => newerVersion(["2.0.23", "2.1.4-alpine"], "2.1.4")).toThrow('no tag "2.1.4"');
  });
  it("refuses a current version it cannot compare", () => {
    expect(() => newerVersion(["2.0.0"], "latest")).toThrow("not a plain x.y.z");
  });
});

describe("the catalog entry moved to a new version (spec 238)", () => {
  it("moves its own version by the same step as the program", () => {
    expect(nextEntryVersion("1.2.3", "2.14.4", "2.14.5")).toBe("1.2.4");
    expect(nextEntryVersion("1.2.3", "2.14.4", "2.15.1")).toBe("1.3.0");
    expect(nextEntryVersion("1.2.3", "2.14.4", "3.0.0")).toBe("2.0.0");
  });
  it("changes the two versions and the digest, and nothing else", () => {
    const entry = { id: "z", version: "1.0.0", upstreamVersion: "2.14.4", digest: "sha256:a" };
    expect(movedEntry(entry as ServiceCatalogEntry, "2.15.0", "sha256:b")).toEqual({
      id: "z",
      version: "1.1.0",
      upstreamVersion: "2.15.0",
      digest: "sha256:b",
    });
  });
  it("touches only this entry in the file, even when another has the same version", () => {
    const [a, b] = ["a", "b"].map((id) => ({
      id,
      version: "1.0.0",
      upstreamVersion: "2.0.0",
      digest: "sha256:x",
    }));
    const text = JSON.stringify([a, b], null, 2);
    const result = moveInFile(text, b as ServiceCatalogEntry, "2.0.1", "sha256:y");
    expect(JSON.parse(result)).toEqual([
      a,
      { id: "b", version: "1.0.1", upstreamVersion: "2.0.1", digest: "sha256:y" },
    ]);
  });
});
