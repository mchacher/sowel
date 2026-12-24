/* eslint-disable react-refresh/only-export-components -- a helper of the tests, never served */
// Spec 243 — a house made of data for the tests of the Connections pages: the
// shipped catalogues, and one integration with its services that do not exist.
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { vi } from "vitest";
import capabilities from "../../../../services/capabilities.json";
import registry from "../../../../plugins/registry.json";
import * as api from "../../api";
import * as connections from "../../api/connections";
import { AddConnectionPage } from "../../pages/AddConnectionPage";
import { ConnectionPage } from "../../pages/ConnectionPage";
import { ConnectionSetupPage } from "../../pages/ConnectionSetupPage";
import { ConnectionsPage } from "../../pages/ConnectionsPage";
import { ExternalServicePage } from "../../pages/ExternalServicePage";
import { ServiceInstancePage } from "../../pages/ServiceInstancePage";
import { useUpdates } from "../../store/useUpdates";
import { useServices } from "../../store/useServices";
import { forgetUpdateCheck } from "../../store/useUpdateCheck";
import { render } from "../../test-utils";
import type {
  CapabilityInfo,
  ExternalService,
  IntegrationInfo,
  PluginInfo,
  PluginManifest,
  ServiceCatalogItem,
  ServiceInstanceView,
  SetupJob,
} from "../../types";
import { available, catalog as shipped, instanceOf } from "../services/fixtures";
import { useHouseStore } from "./house-store";

const text = (en: string) => ({ en, fr: en });

/** A service nobody wrote a line of code for. */
export const orchid = {
  ...shipped[0],
  id: "orchid",
  name: "Orchid bridge",
  description: text("Talks to the orchids."),
  manifest: {
    ...shipped[0].manifest,
    multiple: false,
    preciousData: true,
    inputs: [
      { key: "pot", type: "text", label: text("Pot number"), required: true },
      { key: "light", type: "text", label: text("Light level"), default: "7" },
    ],
    requires: [
      {
        capability: "water-tank",
        fields: [{ key: "address", label: text("Address"), required: true }],
      },
    ],
    provides: [{ capability: "orchid-bridge", values: {} }],
    ports: [],
  },
} as unknown as ServiceCatalogItem;
export const tank = {
  ...shipped[0],
  id: "tank",
  name: "Water tank",
  description: text("Keeps the water."),
  manifest: {
    ...shipped[0].manifest,
    multiple: false,
    inputs: [],
    requires: [],
    provides: [{ capability: "water-tank", values: {} }],
    ports: [],
  },
} as unknown as ServiceCatalogItem;
export const orchids = {
  id: "orchids",
  type: "integration",
  name: "sowel-orchids",
  version: "1.0.0",
  description: "",
  icon: "Flower",
  author: "someone",
  repo: "someone/orchids",
  tier: "official",
  settings: [
    { key: "species", label: "Species", type: "text", required: true },
    { key: "bridge_url", label: "Bridge", type: "text", required: true },
  ],
  requires: [{ capability: "orchid-bridge", settings: { url: "bridge_url" } }],
  connection: {
    name: text("Orchids"),
    examples: text("Flowers"),
    group: "greenhouse",
    kind: "local",
  },
} as unknown as PluginManifest;

export const services = [...shipped, orchid, tank];
export const store = [
  ...(registry as unknown as PluginManifest[]).filter((e) => e.type === "integration"),
  orchids,
];
export const manifestOf = (id: string) => store.find((m) => m.id === id)!;

/** An installed integration, as the API lists it. */
export function integrationOf(id: string, over: Partial<IntegrationInfo> = {}): IntegrationInfo {
  const m = manifestOf(id);
  return {
    id,
    name: m.name,
    description: m.description,
    icon: m.icon,
    status: "connected",
    configured: true,
    settings: m.settings ?? [],
    settingValues: Object.fromEntries((m.settings ?? []).map((s) => [s.key, s.defaultValue ?? ""])),
    sources: (m.requires ?? []).map((r) => ({
      capability: r.capability,
      optional: r.optional === true,
      multiple: r.combine === "comma-list",
      settings: Object.values(r.settings),
      instances: [],
      external: null,
    })),
    connection: m.connection,
    deviceCount: 3,
    offlineDeviceCount: 0,
    pluginVersion: m.version,
    enabled: true,
    ...over,
  };
}

/** The same, fed by instances or by services elsewhere, need by need. */
export const fedBy = (
  id: string,
  from: Record<string, string>,
  over: Partial<IntegrationInfo> = {},
) => {
  const base = integrationOf(id, over);
  return {
    ...base,
    sources: base.sources!.map((s) => {
      const source = from[s.capability];
      if (!source) return s;
      return source.startsWith("ext:") ? { ...s, external: source } : { ...s, instances: [source] };
    }),
  };
};

export interface TestHouse {
  integrations: IntegrationInfo[];
  instances: ServiceInstanceView[];
  externals: ExternalService[];
  packages?: Partial<Record<string, Partial<PluginInfo>>>;
  /** What the store says of an entry besides its manifest. */
  offers?: Record<string, object>;
  setup: SetupJob | null;
}
/** What the fake server has. A test changes it, then tells the pages. */
export let server: TestHouse;

export function emptyHouse() {
  server = { integrations: [], instances: [], externals: [], setup: null };
  useServices.setState({
    instances: [],
    loaded: false,
    error: null,
    availability: null,
    catalog: [],
    progress: {},
    install: null,
    setup: null,
  });
  useUpdates.setState({ items: {} });
  useHouseStore.setState({ data: null, error: null });
  forgetUpdateCheck();
  const packages = () =>
    server.integrations.map((i) => ({
      manifest: { ...manifestOf(i.id), version: i.pluginVersion ?? "1.0.0" },
      enabled: i.enabled !== false,
      installedAt: "2026-12-01T00:00:00.000Z",
      status: i.status,
      deviceCount: i.deviceCount,
      offlineDeviceCount: i.offlineDeviceCount,
      latestVersion: i.latestVersion,
      ...server.packages?.[i.id],
    })) as PluginInfo[];
  vi.mocked(api.getIntegrations).mockImplementation(async () => server.integrations);
  vi.mocked(api.getPlugins).mockImplementation(async () => packages());
  vi.mocked(api.getPluginStore).mockImplementation(async () =>
    store
      .filter((m) => !server.integrations.some((i) => i.id === m.id))
      .map((m) => ({ ...m, ...server.offers?.[m.id] })),
  );
  vi.mocked(api.getPluginSources).mockResolvedValue([]);
  vi.mocked(api.refreshPluginStore).mockImplementation(async () => ({
    count: store.length,
    source: "remote",
    checkedAt: new Date().toISOString(),
    skipped: false,
  }));
  vi.mocked(api.getServiceInstances).mockImplementation(async () => server.instances);
  vi.mocked(api.getServiceAvailability).mockResolvedValue(available);
  vi.mocked(api.getServiceCatalog).mockResolvedValue(services);
  vi.mocked(api.getSerialDevices).mockResolvedValue([]);
  vi.mocked(api.getServiceLog).mockResolvedValue({ entries: [], routine: 0 });
  vi.mocked(api.getPluginRequirements).mockResolvedValue([]);
  vi.mocked(api.getSettings).mockResolvedValue({});
  vi.mocked(connections.getCapabilities).mockResolvedValue(
    capabilities as unknown as Record<string, CapabilityInfo>,
  );
  vi.mocked(connections.getExternalServices).mockImplementation(async () => server.externals);
  vi.mocked(connections.getSetup).mockImplementation(async () => server.setup);
  vi.mocked(connections.probeService).mockResolvedValue("ok");
}

export const jobOf = (integrationId: string | null, over: Partial<SetupJob> = {}): SetupJob => ({
  integrationId,
  status: "running",
  steps: [],
  error: null,
  startedAt: "2026-12-23T10:00:00.000Z",
  ...over,
});

/** The house as the server has it now, as an event would bring it. */
export async function tell(change: Partial<TestHouse>) {
  Object.assign(server, change);
  if ("setup" in change) useServices.setState({ setup: server.setup });
  await Promise.all([useServices.getState().refresh(), useHouseStore.getState().load()]);
}

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}

export function visit(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/connections" element={<ConnectionsPage />} />
        <Route path="/connections/add" element={<AddConnectionPage />} />
        <Route path="/connections/add/:id" element={<ConnectionSetupPage />} />
        <Route path="/connections/services/external/:key" element={<ExternalServicePage />} />
        <Route path="/connections/services/:id" element={<ServiceInstancePage />} />
        <Route path="/connections/:id" element={<ConnectionPage />} />
        <Route path="*" element={null} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

export { instanceOf };
