import { describe, expect, it } from "vitest";
import type { IntegrationInfo, PluginManifest, ServiceIssue, SetupJob } from "../../types";
import { catalog, instanceOf } from "../services/fixtures";
import { entryOf, fieldProblem, matches, ownerOf, type Field } from "./catalog";
import { faultOf, faultRank, faultTone } from "./faults";

const manifest = (id: string, capabilities: string[]) =>
  ({
    id,
    name: id,
    description: "",
    icon: "Plug",
    requires: capabilities.map((capability) => ({ capability, settings: {} })),
  }) as unknown as PluginManifest;
const [bus, radio] = catalog;
const cap = (s: typeof bus) => s.manifest.provides[0].capability;
const entries = [
  entryOf(manifest("one", [cap(bus), cap(radio)]), "en"),
  entryOf(manifest("two", [cap(bus)]), "en"),
];
const shared = instanceOf(bus, { plugins: ["one", "two"] });
const own = instanceOf(radio, { plugins: ["one"] });
const issue = (instanceId: string) => ({ instanceId, name: instanceId }) as ServiceIssue;

const NOW = Date.parse("2026-12-23T12:00:00Z");
const fault = (over: Partial<IntegrationInfo> = {}, setup: SetupJob | null = null) =>
  faultOf(
    {
      id: "one",
      status: "connected",
      configured: true,
      deviceCount: 2,
      offlineDeviceCount: 0,
      ...over,
    } as IntegrationInfo,
    { entries, instances: [shared, own], setup, now: NOW },
  );

describe("faultOf (FR8)", () => {
  it("says nothing of an integration that works", () => {
    expect(fault()).toBeNull();
  });

  it("asks to sign in, first and again, once there is nothing left to type", () => {
    const settings = [{ key: "client", label: "Client", type: "text", required: true }] as never;
    const first: Partial<IntegrationInfo> = {
      configured: false,
      status: "not_configured",
      deviceCount: 0,
      supportsOAuth: true,
      settings,
      settingValues: { client: "" },
    };
    expect(fault(first)?.kind).toBe("unfinished");
    const filled = { ...first, settingValues: { client: "abc" } };
    expect(fault(filled)).toEqual({ kind: "auth", again: false });
    expect(fault({ ...filled, supportsOAuth: false })?.kind).toBe("unfinished");
    expect(fault({ ...filled, configured: true, status: "error", deviceCount: 2 })).toEqual({
      kind: "auth",
      again: true,
    });
  });

  it("goes through the table in its order", () => {
    const all: Partial<IntegrationInfo> = {
      enabled: false,
      missing: [cap(bus)],
      status: "disconnected",
      serviceIssues: [issue(shared.id), issue(own.id)],
      configured: false,
    };
    const job = {
      integrationId: "one",
      status: "running",
      steps: [{ kind: "package", status: "running" }],
    } as SetupJob;
    expect(fault(all, job)).toEqual({ kind: "installing" });
    const change = { ...job, steps: [{ kind: "link", status: "running" }] } as SetupJob;
    expect(fault(all, change)).toEqual({ kind: "installing", change: true });
    expect(fault(all, { ...job, status: "failed" })?.kind).toBe("paused");
    expect(fault({ ...all, enabled: true })?.kind).toBe("missing");
    const down = { ...all, enabled: true, missing: undefined };
    // Its own service first: it is repaired here, whatever else is down.
    expect(fault(down)).toEqual({ kind: "own", issue: issue(own.id) });
    expect(fault({ ...down, serviceIssues: [issue(shared.id)] })?.kind).toBe("shared");
    expect(fault({ ...down, serviceIssues: [] })?.kind).toBe("unfinished");
    expect(fault({ status: "disconnected" })?.kind).toBe("down");
    expect(fault({ status: "error" })?.kind).toBe("down");
  });

  it("asks to sign in, the first time or again", () => {
    const oauth = { status: "disconnected" as const, supportsOAuth: true };
    expect(fault({ ...oauth, deviceCount: 0 })).toEqual({ kind: "auth", again: false });
    expect(fault(oauth)).toEqual({ kind: "auth", again: true });
  });

  it("waits two days before saying that every device is silent", () => {
    const since = (lastSeen: string) => fault({ offlineDeviceCount: 2, lastSeen });
    expect(since("2026-12-22T12:00:00Z")).toBeNull();
    expect(since("2026-12-20T12:00:00Z")?.kind).toBe("silent");
    expect(fault({ offlineDeviceCount: 1, lastSeen: "2026-01-01T00:00:00Z" })).toBeNull();
  });

  it("puts what the admin can fix first, and paused last", () => {
    const ranks = [
      fault({ status: "disconnected" }),
      fault({ offlineDeviceCount: 2, lastSeen: "2026-01-01T00:00:00Z" }),
      fault({ status: "disconnected", serviceIssues: [issue(shared.id)] }),
      null,
      fault({ enabled: false }),
    ].map(faultRank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(faultTone(fault({ enabled: false })!)).toBe("off");
    expect(faultTone(fault({ status: "disconnected" })!)).toBe("error");
  });
});

describe("the catalogue", () => {
  it("gives a service to the only integration able to use it", () => {
    expect(ownerOf(own, entries)).toBe("one");
    expect(ownerOf(shared, entries)).toBeNull();
    expect(ownerOf({ ...own, plugins: [] }, entries)).toBeNull();
  });

  it("shows a package without any declaration, from its own manifest", () => {
    const entry = entryOf({ ...manifest("mine", []), description: "My box" }, "fr", "personal");
    expect(entry).toMatchObject({ name: "mine", examples: "My box", group: "other", kind: "none" });
  });

  it("speaks the language asked, and finds brands and services without accents", () => {
    const entry = entryOf(
      {
        ...manifest("rain", []),
        connection: { name: { en: "Rain", fr: "Pluviomètre" }, keywords: ["Acme"], group: "odd" },
      },
      "fr",
    );
    expect(entry.name).toBe("Pluviomètre");
    expect(entry.group).toBe("other");
    expect(matches(entry, "pluviometre acme")).toBe(true);
    expect(matches(entry, "brok", ["Broker"])).toBe(true);
    expect(matches(entry, "weather", ["Weather and air"])).toBe(true);
    expect(matches(entry, "lamp")).toBe(false);
  });

  it("refuses what the server would refuse", () => {
    const field = (over: Partial<Field>): Field => ({
      key: "k",
      label: "K",
      type: "number",
      required: false,
      advanced: false,
      ...over,
    });
    expect(fieldProblem(field({}), "")).toBeNull();
    expect(fieldProblem(field({ required: true }), " ")).toEqual({ reason: "required" });
    expect(fieldProblem(field({}), "abc")).toEqual({ reason: "number" });
    expect(fieldProblem(field({ min: 60 }), "5")).toEqual({ reason: "min", limit: 60 });
    expect(fieldProblem(field({ max: 9 }), "10")).toEqual({ reason: "max", limit: 9 });
    expect(fieldProblem(field({ type: "text", pattern: "a+" }), "ab")).toEqual({
      reason: "pattern",
    });
  });
});
