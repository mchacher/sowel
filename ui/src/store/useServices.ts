import { create } from "zustand";
import type {
  ServiceAvailability,
  ServiceCatalogItem,
  ServiceInstanceView,
  ServiceProgress,
  SetupJob,
} from "../types";
import {
  ApiError,
  getServiceAvailability,
  getServiceCatalog,
  getServiceInstances,
  installService,
  updateService,
  type ServiceInstallRequest,
} from "../api";
import { apiErrorText } from "../lib/api-error";
import { serviceErrorText } from "../lib/service-text";
import i18n from "../i18n";

/** One install to do; its request may need the instance made just before it. */
export interface InstallStep {
  serviceId: string;
  request: (previousId: string | null) => ServiceInstallRequest;
}

/** The install the panel shows. It goes on when the panel closes. */
export interface InstallRun {
  /** Services to install, in order; `current` is the index in it. */
  serviceIds: string[];
  current: number;
  instanceId: string | null;
  status: "running" | "done" | "failed";
  /** Why it was refused before it began, when it was. */
  refusal: string | null;
  /** Service id → the instance made for it: a second try takes it as it is. */
  made: Record<string, string>;
  /** The data an uninstalled service left, when the refusal asks what to do. */
  kept: KeptData[];
}

export interface KeptData {
  containerName: string;
  name: string;
  createdAt?: string;
}

/** What a `kept_data` refusal lists; nothing for any other error. */
export function keptDataOf(err: unknown): KeptData[] {
  const kept = err instanceof ApiError ? err.body.kept : undefined;
  return Array.isArray(kept) ? (kept as KeptData[]) : [];
}

/**
 * Spec 238 — the managed services, read on a page's mount and again at each
 * `service.*` event of the `system` topic. The events of an operation in
 * progress are kept here, so a page opened meanwhile shows them.
 */
interface ServicesStore {
  instances: ServiceInstanceView[];
  loaded: boolean;
  error: string | null;
  /** Why the catalog or the state of Docker could not be read. */
  catalogError: string | null;
  availability: ServiceAvailability | null;
  catalog: ServiceCatalogItem[];
  /** The steps of the last operation of each instance, in order. */
  progress: Record<string, ServiceProgress[]>;
  install: InstallRun | null;
  /** Spec 243 — the setup the server carries, or the last one, as it told it. */
  setup: SetupJob | null;
  refresh: () => Promise<void>;
  /** The catalog and whether Docker can be used: what the pages need besides. */
  loadCatalog: (fresh?: boolean) => Promise<void>;
  /** An answer of the API, before the events that follow it. */
  upsert: (instance: ServiceInstanceView) => void;
  handleProgress: (progress: ServiceProgress) => void;
  /** Resolves true when the operation of an instance ended well. */
  waitForEnd: (instanceId: string) => Promise<boolean>;
  /** Updates a service and waits: false when it did not take the new version. Rejects when refused. */
  updateToEnd: (instanceId: string) => Promise<boolean>;
  /** Rejects when the first install is refused: nothing has started then. */
  runInstall: (steps: InstallStep[]) => Promise<void>;
  clearInstall: () => void;
}

/** Without an event for that long, the list is read anyway. */
const SAFETY_REFRESH_MS = 5_000;

/** The read in flight, and whether something changed since it left. */
let reading: Promise<void> | null = null;
let again = false;

export const useServices = create<ServicesStore>((set, get) => ({
  instances: [],
  loaded: false,
  error: null,
  catalogError: null,
  availability: null,
  catalog: [],
  progress: {},
  install: null,
  setup: null,

  refresh: () => {
    if (reading) {
      again = true;
      return reading;
    }
    reading = (async () => {
      do {
        again = false;
        try {
          set({ instances: await getServiceInstances(), loaded: true, error: null });
        } catch (err) {
          set({ error: apiErrorText(err) });
        }
      } while (again);
      reading = null;
    })();
    return reading;
  },

  loadCatalog: async (fresh) => {
    try {
      const [availability, catalog] = await Promise.all([
        getServiceAvailability(),
        getServiceCatalog(fresh),
      ]);
      set({ availability, catalog, catalogError: null });
    } catch (err) {
      set({ catalogError: apiErrorText(err) });
    }
  },

  upsert: (instance) =>
    set((s) => ({
      instances: s.instances.some((i) => i.id === instance.id)
        ? s.instances.map((i) => (i.id === instance.id ? instance : i))
        : [...s.instances, instance],
    })),

  handleProgress: (event) =>
    set((s) => {
      const before = s.progress[event.instanceId] ?? [];
      const last = before[before.length - 1];
      // A step that starts over begins another operation.
      const fresh =
        event.status === "running" &&
        event.percent === undefined &&
        event.step !== "wire" &&
        (last?.operation !== event.operation || before.some((p) => p.step === event.step));
      const steps = fresh ? [] : before.filter((p) => p.step !== event.step);
      return { progress: { ...s.progress, [event.instanceId]: [...steps, event] } };
    }),

  waitForEnd: async (instanceId) => {
    const running = () => get().instances.find((i) => i.id === instanceId)?.busy === true;
    for (;;) {
      if (!running()) {
        // A list read before the operation began says the same: ask again.
        await get().refresh();
        const state = get().instances.find((i) => i.id === instanceId)?.state;
        if (!running()) return state === "running" || state === "stopped";
      }
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          unsubscribe();
          resolve();
        };
        const timer = setTimeout(() => void get().refresh().then(done), SAFETY_REFRESH_MS);
        const unsubscribe = useServices.subscribe((s, p) => {
          if (s.instances !== p.instances) done();
        });
      });
    }
  },

  updateToEnd: async (instanceId) => {
    get().upsert(await updateService(instanceId));
    const ended = await get().waitForEnd(instanceId);
    // Gone back to the version before: it runs, and still has its update.
    return ended && !get().instances.find((i) => i.id === instanceId)?.updateVersion;
  },

  runInstall: async (steps) => {
    const serviceIds = steps.map((s) => s.serviceId);
    const made: Record<string, string> = {};
    const begin = async (index: number, previousId: string | null): Promise<string> => {
      const instance = await installService(steps[index].request(previousId));
      get().upsert(instance);
      set({
        install: {
          serviceIds,
          current: index,
          instanceId: instance.id,
          status: "running",
          refusal: null,
          made: { ...made },
          kept: [],
        },
      });
      return instance.id;
    };
    const first = await begin(0, null);
    void (async () => {
      let id = first;
      let ok = await get().waitForEnd(id);
      for (let i = 1; ok && i < steps.length; i++) {
        made[steps[i - 1].serviceId] = id;
        try {
          id = await begin(i, id);
          ok = await get().waitForEnd(id);
        } catch (err) {
          const refusal = serviceErrorText(err, i18n.t.bind(i18n));
          set({
            install: {
              serviceIds,
              current: i,
              instanceId: null,
              status: "failed",
              refusal,
              made: { ...made },
              kept: keptDataOf(err),
            },
          });
          return;
        }
      }
      set((s) => ({ install: s.install && { ...s.install, status: ok ? "done" : "failed" } }));
    })();
  },

  clearInstall: () => set({ install: null }),
}));
