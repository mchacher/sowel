import "../i18n/services";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import { useServices } from "./useServices";
import { catalog, instanceOf, mosquitto, zigbee2mqtt } from "../components/services/fixtures";
import type { ServiceProgress } from "../types";

vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  getServiceInstances: vi.fn(),
  installService: vi.fn(),
}));

const store = useServices.getState;
const list = vi.mocked(api.getServiceInstances);
const step = (over: Partial<ServiceProgress>): ServiceProgress => ({
  instanceId: "a",
  operation: "install",
  step: "check",
  status: "running",
  ...over,
});

beforeEach(() => {
  list.mockReset().mockResolvedValue([]);
  vi.mocked(api.installService).mockReset();
  useServices.setState({ instances: [], progress: {}, install: null, catalog });
});

/** The event of an end makes the list read again; here, the test does. */
const until = (check: () => void) =>
  vi.waitFor(async () => {
    await store().refresh();
    check();
  });

describe("the services store (spec 238)", () => {
  it("keeps one line per step, and starts over with the next operation", () => {
    const steps = () => store().progress.a.map((p) => `${p.step} ${p.status} ${p.percent ?? ""}`);
    store().handleProgress(step({}));
    store().handleProgress(step({ status: "done" }));
    store().handleProgress(step({ step: "pull" }));
    store().handleProgress(step({ step: "pull", percent: 40 }));
    expect(steps()).toEqual(["check done ", "pull running 40"]);
    store().handleProgress(step({ operation: "reconfigure" }));
    expect(steps()).toEqual(["check running "]);
  });

  it("reads again what changed while a read was in flight", async () => {
    let answer: (v: never[]) => void = () => {};
    list.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const first = store().refresh();
    const second = store().refresh();
    list.mockResolvedValueOnce([instanceOf(mosquitto)]);
    answer([]);
    await Promise.all([first, second]);
    expect(store().instances).toHaveLength(1);
  });

  it("does not take an old list for the end of an operation", async () => {
    const busy = instanceOf(mosquitto, { busy: true, state: "updating" });
    // The list on the page still says it runs, not that it is being changed.
    useServices.setState({ instances: [instanceOf(mosquitto)] });
    list.mockResolvedValue([busy]);
    let ended: boolean | null = null;
    const wait = store()
      .waitForEnd(busy.id)
      .then((ok) => (ended = ok));
    await new Promise((r) => setTimeout(r, 10));
    expect(ended).toBeNull();
    list.mockResolvedValue([instanceOf(mosquitto, { state: "error" })]);
    await store().refresh();
    await wait;
    expect(ended).toBe(false);
  });

  it("installs the broker first, then the service that uses it", async () => {
    const broker = instanceOf(mosquitto);
    const zigbee = instanceOf(zigbee2mqtt);
    vi.mocked(api.installService).mockResolvedValueOnce({ ...broker, busy: true });
    list.mockResolvedValue([{ ...broker, busy: true }]);
    await store().runInstall([
      { serviceId: "mosquitto", request: () => ({ serviceId: "mosquitto", name: "Mosquitto" }) },
      {
        serviceId: "zigbee2mqtt",
        request: (id) => ({
          serviceId: "zigbee2mqtt",
          name: "Zigbee2MQTT",
          requires: { "mqtt-broker": { kind: "instance", instanceId: id! } },
        }),
      },
    ]);
    expect(api.installService).toHaveBeenCalledTimes(1);

    vi.mocked(api.installService).mockResolvedValueOnce({ ...zigbee, busy: true });
    list.mockResolvedValue([broker, zigbee]);
    await until(() => expect(store().install?.status).toBe("done"));
    expect(vi.mocked(api.installService).mock.calls[1][0].requires).toEqual({
      "mqtt-broker": { kind: "instance", instanceId: broker.id },
    });
  });

  it("stops there when the broker fails, and says why the next one is refused", async () => {
    const broker = instanceOf(mosquitto);
    const steps = ["mosquitto", "zigbee2mqtt"].map((serviceId) => ({
      serviceId,
      request: () => ({ serviceId, name: serviceId }),
    }));
    vi.mocked(api.installService).mockResolvedValueOnce({ ...broker, busy: true });
    await store().runInstall(steps); // the list is empty: it was taken away
    await until(() => expect(store().install?.status).toBe("failed"));
    expect(api.installService).toHaveBeenCalledTimes(1);

    vi.mocked(api.installService)
      .mockResolvedValueOnce({ ...broker, busy: true })
      .mockRejectedValueOnce(new api.ApiError(409, "taken", { body: { code: "name_taken" } }));
    list.mockResolvedValue([broker]);
    await store().runInstall(steps);
    await until(() => expect(store().install?.refusal).toMatch(/already has this name/));
  });
});
