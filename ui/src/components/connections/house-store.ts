import { create } from "zustand";
import type {
  CapabilityInfo,
  ExternalService,
  IntegrationInfo,
  PluginInfo,
  PluginManifest,
  PluginSource,
} from "../../types";
import { getIntegrations, getPluginSources, getPlugins, getPluginStore } from "../../api";
import { getCapabilities, getExternalServices } from "../../api/connections";
import { apiErrorText } from "../../lib/api-error";

interface Data {
  integrations: IntegrationInfo[];
  packages: PluginInfo[];
  store: PluginManifest[];
  sources: PluginSource[];
  externals: ExternalService[];
  capabilities: Record<string, CapabilityInfo>;
}

/** What an install, an update or a removal changes: the rest need not be read again. */
const packagesOf = (integrations: IntegrationInfo[]) =>
  integrations.map((i) => `${i.id} ${i.pluginVersion} ${i.enabled} ${i.latestVersion}`).join();

/** A read asked while another runs is done once more after it, not beside it. */
let reading: Promise<void> | null = null;
let again: "all" | "live" | null = null;
/** Something of the last whole read is missing: the next one is whole too. */
let partial = false;

export const useHouseStore = create<{
  data: Data | null;
  error: string | null;
  /** Everything. With `live`, only what changes on its own, unless a package did. */
  load: (what?: "all" | "live") => Promise<void>;
}>((set, get) => {
  const read = async (what: "all" | "live") => {
    const before = get().data;
    // Without the list there is no page. The rest keeps what was known.
    const live = Promise.all([
      getIntegrations(),
      getExternalServices().catch(() => before?.externals ?? []),
    ]);
    if (what === "live" && before && !partial) {
      const [integrations, externals] = await live;
      if (packagesOf(integrations) === packagesOf(before.integrations)) {
        return set({ data: { ...before, integrations, externals }, error: null });
      }
    }
    let missing: unknown = null;
    /** Keeps what was known, and says what could not be read: an empty catalogue is no fact. */
    const orKnown =
      <T>(known: T) =>
      (err: unknown): T => {
        missing = err;
        return known;
      };
    const [[integrations, externals], packages, store, sources, capabilities] = await Promise.all([
      live,
      getPlugins(),
      getPluginStore().catch(orKnown(before?.store ?? [])),
      getPluginSources().catch(() => before?.sources ?? []),
      before && Object.keys(before.capabilities).length > 0
        ? before.capabilities // shipped with Sowel
        : getCapabilities().catch(orKnown({})),
    ]);
    set({
      data: { integrations, packages, store, sources, externals, capabilities },
      error: missing === null ? null : apiErrorText(missing),
    });
    partial = missing !== null;
  };
  return {
    data: null,
    error: null,
    load: (what = "all") => {
      if (reading) {
        if (again !== "all") again = what;
        return reading;
      }
      reading = (async () => {
        let next: typeof again = what;
        while (next) {
          again = null;
          try {
            await read(next);
          } catch (err) {
            set({ error: apiErrorText(err) });
          }
          next = again;
        }
        reading = null;
      })();
      return reading;
    },
  };
});

export const reloadHouse = () => useHouseStore.getState().load();
