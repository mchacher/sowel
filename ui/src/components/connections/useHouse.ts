import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { IntegrationInfo, PluginInfo, PluginSource, SetupJob } from "../../types";
import { getSetup } from "../../api/connections";
import { useHouseStore } from "./house-store";
import { useDevices } from "../../store/useDevices";
import { useServices } from "../../store/useServices";
import { useWsSubscription } from "../../hooks/useWsSubscription";
import { useWebSocket, type WsTopic } from "../../store/useWebSocket";
import { buildEntries, type Entry } from "./catalog";
import type { House } from "./needs";

export interface ConnectionsHouse extends House {
  entries: Entry[];
  /** The line of the attached Solite boxes, which is no package. */
  core: IntegrationInfo[];
  packages: PluginInfo[];
  sources: PluginSource[];
  setup: SetupJob | null;
  /** The setup found when the page opened, with what was asked. */
  opened: SetupJob | null;
}

/** An integration tells why it cannot connect a moment after it started (spec 216). */
const LATE_STATUS_MS = 3_000;
const BURST_MS = 300;
/** Without an event for that long, the setup under way is read anyway. */
const SETUP_POLL_MS = 5_000;

const TOPICS: WsTopic[] = ["devices"];

/** Everything the Connections pages show, read again whenever something changes. */
export function useHouse(): { house: ConnectionsHouse | null; error: string | null } {
  const { i18n } = useTranslation();
  const lang = i18n.language?.split("-")[0] ?? "en";
  const { data, error: houseError, load } = useHouseStore();
  const statuses = useWebSocket((s) => s.integrationStatuses);
  const services = useServices();
  const { instances, catalog, availability, loaded, setup, refresh, loadCatalog } = services;
  const error = houseError ?? services.error ?? services.catalogError;
  // Those of the page before may leave the devices out.
  useWsSubscription(TOPICS);
  const setupStatus = setup?.status;
  // Devices that come, go, or stop answering: their count is on every page.
  const devices = useDevices((s) => {
    const all = Object.values(s.devices);
    return `${all.length} ${all.filter((d) => d.status === "online").length}`;
  });

  useEffect(() => {
    void refresh();
    void loadCatalog();
  }, [refresh, loadCatalog]);
  useEffect(() => {
    void load();
  }, [load]);
  // Events come in bursts: one read for all of them.
  useEffect(() => {
    if (!useHouseStore.getState().data) return;
    const timer = setTimeout(() => void load("live"), BURST_MS);
    return () => clearTimeout(timer);
  }, [load, statuses, instances, setupStatus, devices]);
  const waiting = data?.integrations.some((i) => i.enabled !== false && i.status !== "connected");
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => void load("live"), LATE_STATUS_MS);
    return () => clearTimeout(timer);
  }, [load, waiting, statuses]);

  const [opened, setOpened] = useState<SetupJob | null>(null);
  const readSetup = useCallback(
    (first = false) =>
      getSetup()
        .then((job) => {
          if (first) setOpened(job);
          const now = useServices.getState().setup;
          // The server forgets a job that ended well: keep what was told of it.
          if (job || now?.status === "running") {
            useServices.setState({ setup: job ?? { ...now!, status: "done" } });
          }
        })
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    void readSetup(true);
  }, [readSetup]);
  useEffect(() => {
    // It links and unlinks services without a word on each: read them once over.
    if (setupStatus !== "running") {
      if (setupStatus) void refresh();
      return;
    }
    const timer = setInterval(() => void readSetup(), SETUP_POLL_MS);
    return () => clearInterval(timer);
  }, [setupStatus, readSetup, refresh]);

  const entries = useMemo(() => {
    if (!data) return [];
    // Once it runs, an integration tells its settings itself.
    const live = new Map(data.integrations.map((i) => [i.id, i.settings]));
    const packages = data.packages.map((p) => {
      const settings = live.get(p.manifest.id);
      return settings ? { ...p, manifest: { ...p.manifest, settings } } : p;
    });
    return buildEntries(data.store, packages, lang);
  }, [data, lang]);
  const house = useMemo(
    () =>
      data && loaded
        ? {
            ...data,
            integrations: data.integrations.filter((i) => !i.core),
            core: data.integrations.filter((i) => i.core),
            entries,
            instances,
            services: catalog,
            canInstall: availability?.available === true,
            blocked: availability?.reason ?? null,
            setup,
            opened,
          }
        : null,
    [data, loaded, entries, instances, catalog, availability, setup, opened],
  );
  return { house, error };
}
