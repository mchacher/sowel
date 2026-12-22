import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor, userEvent } from "../../test-utils";
import i18n from "../../i18n";
import { IntegrationDrawer } from "./IntegrationDrawer";
import { MemoryRouter } from "react-router-dom";
import * as api from "../../api";
import { useServices } from "../../store/useServices";
import { available, instanceOf, mosquitto } from "../services/fixtures";
import type { IntegrationInfo } from "../../types";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  updateSettings: vi.fn().mockResolvedValue(undefined),
  getPluginOAuthUrl: vi.fn().mockResolvedValue({ url: "https://auth.example/authorize" }),
  startIntegration: vi.fn().mockResolvedValue(undefined),
  restartIntegration: vi.fn().mockResolvedValue(undefined),
  getPluginRequirements: vi.fn().mockResolvedValue([]),
  linkPluginRequirement: vi.fn().mockResolvedValue([]),
  getServiceInstances: vi.fn().mockResolvedValue([]),
  getServiceCatalog: vi.fn().mockResolvedValue([]),
  getServiceAvailability: vi.fn().mockResolvedValue(null),
  actOnService: vi.fn().mockResolvedValue(undefined),
}));

/**
 * Spec 212 — seen on 2026-11-17 while setting up the Tesla plugin: the Connect
 * button said "Connect with Samsung", Start turned into "Fill required fields"
 * without naming the field, and Connect ignored unsaved edits.
 */
function tesla(over: Partial<IntegrationInfo> = {}): IntegrationInfo {
  return {
    id: "tesla",
    name: "Tesla",
    description: "Tesla through the official Fleet API",
    icon: "Car",
    status: "not_configured",
    configured: false,
    enabled: true,
    supportsOAuth: true,
    deviceCount: 0,
    offlineDeviceCount: 0,
    settings: [
      { key: "client_id", label: "Client ID", type: "text", required: true },
      { key: "domain", label: "Domain", type: "text", required: true },
      { key: "charger", label: "Charger", type: "text", required: false },
    ],
    settingValues: { client_id: "abc", domain: "", charger: "" },
    ...over,
  };
}

function open(integration: IntegrationInfo = tesla()) {
  const onRefresh = vi.fn();
  render(<IntegrationDrawer integration={integration} onClose={() => {}} onRefresh={onRefresh} />);
  return { onRefresh };
}

let assigned: string | null;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.mocked(api.updateSettings)
    .mockClear()
    .mockResolvedValue(undefined as never);
  vi.mocked(api.getPluginOAuthUrl).mockClear();
  assigned = null;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      ...window.location,
      assign: (v: string) => {
        assigned = v;
      },
    },
  });
});

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("IntegrationDrawer — Connect button (spec 212)", () => {
  it("names the plugin, not Samsung", () => {
    open(tesla({ settingValues: { client_id: "abc", domain: "d.example", charger: "" } }));
    expect(screen.getByRole("button", { name: "Connect to Tesla" })).toBeTruthy();
    expect(screen.queryByText(/Samsung/)).toBeNull();
  });

  it("keeps Start's name and names the missing field, which focuses it", async () => {
    open();
    const start = screen.getByRole("button", { name: "Start" });
    expect((start as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("Fill required fields")).toBeNull();
    expect(screen.getByText("Missing:")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Domain" }));
    expect(document.activeElement).toBe(screen.getByLabelText(/^Domain/));
    // The optional empty field is never listed.
    expect(screen.queryByRole("button", { name: "Charger" })).toBeNull();
    expect(screen.getByText("Fill in first: Domain.")).toBeTruthy();
  });

  it("marks an empty required field only once left, never on open", async () => {
    open();
    const domain = screen.getByLabelText(/^Domain/);
    expect(domain.hasAttribute("aria-invalid")).toBe(false);
    expect(screen.queryByText("Required to start and connect.")).toBeNull();
    await userEvent.click(domain);
    await userEvent.tab();
    expect(domain.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(domain.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Required to start and connect.",
    );
    // The optional field, left empty, stays unmarked.
    await userEvent.click(screen.getByLabelText(/^Charger/));
    await userEvent.tab();
    expect(screen.getByLabelText(/^Charger/).hasAttribute("aria-invalid")).toBe(false);
  });

  it("marks every empty required field after a save", async () => {
    open();
    await userEvent.type(screen.getByLabelText(/^Charger/), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Domain/).getAttribute("aria-invalid")).toBe("true"),
    );
  });

  it("keeps the marks when the list reloads the same integration after a save", async () => {
    const view = render(
      <IntegrationDrawer integration={tesla()} onClose={() => {}} onRefresh={() => {}} />,
    );
    await userEvent.type(screen.getByLabelText(/^Charger/), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Domain/).getAttribute("aria-invalid")).toBe("true"),
    );
    // What IntegrationsPage does after a save: a new object, same id.
    view.rerender(
      <IntegrationDrawer
        integration={tesla({ settingValues: { client_id: "abc", domain: "", charger: "x" } })}
        onClose={() => {}}
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByLabelText(/^Domain/).getAttribute("aria-invalid")).toBe("true");
    // Another integration starts clean.
    view.rerender(
      <IntegrationDrawer
        integration={tesla({ id: "other", name: "Other" })}
        onClose={() => {}}
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByLabelText(/^Domain/).hasAttribute("aria-invalid")).toBe(false);
  });

  it("Reconnect on a connected plugin never saves the form", async () => {
    open(
      tesla({
        status: "connected",
        configured: true,
        settingValues: { client_id: "abc", domain: "d.example", charger: "" },
      }),
    );
    await userEvent.clear(screen.getByLabelText(/^Client ID/));
    await userEvent.click(screen.getByRole("button", { name: "Re-authorize" }));
    await waitFor(() => expect(assigned).toBe("https://auth.example/authorize"));
    expect(api.updateSettings).not.toHaveBeenCalled();
  });

  it("saves unsaved edits before reaching the provider", async () => {
    open();
    await userEvent.type(screen.getByLabelText(/^Domain/), "d.example");
    const connect = screen.getByRole("button", { name: "Save and connect to Tesla" });
    await userEvent.click(connect);
    await waitFor(() => expect(assigned).toBe("https://auth.example/authorize"));
    expect(api.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ "integration.tesla.domain": "d.example" }),
    );
    const saved = vi.mocked(api.updateSettings).mock.invocationCallOrder[0];
    const asked = vi.mocked(api.getPluginOAuthUrl).mock.invocationCallOrder[0];
    expect(saved).toBeLessThan(asked);
  });

  it("does not leave when the save fails", async () => {
    vi.mocked(api.updateSettings).mockRejectedValueOnce(new Error("disk full"));
    open();
    await userEvent.type(screen.getByLabelText(/^Domain/), "d.example");
    await userEvent.click(screen.getByRole("button", { name: "Save and connect to Tesla" }));
    expect(await screen.findByText("disk full")).toBeTruthy();
    expect(api.getPluginOAuthUrl).not.toHaveBeenCalled();
    expect(assigned).toBeNull();
  });

  it("speaks French", async () => {
    await i18n.changeLanguage("fr");
    open(tesla({ settingValues: { client_id: "abc", domain: "d.example", charger: "" } }));
    expect(screen.getByRole("button", { name: "Connecter à Tesla" })).toBeTruthy();
  });
});

describe("IntegrationDrawer — status detail (spec 216)", () => {
  const reason = "Cannot resolve host.docker.internal: add extra_hosts to the compose file";

  it("shows the plugin's reason while it is not connected", () => {
    open(tesla({ status: "disconnected", configured: true, statusDetail: reason }));
    expect(screen.getByText(reason).closest("[role=status]")).toBeTruthy();
  });

  it("hides it once connected", () => {
    open(tesla({ status: "connected", configured: true, statusDetail: reason }));
    expect(screen.queryByText(reason)).toBeNull();
  });

  it("reads the list again a moment after a start", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { onRefresh } = open(
        tesla({
          status: "disconnected",
          configured: true,
          settingValues: { client_id: "abc", domain: "d.example", charger: "" },
        }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Start" }));
      await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
      vi.advanceTimersByTime(3000);
      expect(onRefresh).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hides it on a disabled plugin", () => {
    open(tesla({ status: "error", enabled: false, statusDetail: reason }));
    expect(screen.queryByText(reason)).toBeNull();
  });
});

/**
 * Seen on 2026-11-28 on a fresh install: the Zigbee2MQTT form showed its
 * defaults (broker, base topic) but Save stayed greyed out, and Start ran the
 * plugin with nothing saved, so it stayed "not configured" without a word.
 */
describe("IntegrationDrawer — prefilled defaults", () => {
  function z2m(over: Partial<IntegrationInfo> = {}): IntegrationInfo {
    return {
      id: "zigbee2mqtt",
      name: "Zigbee2MQTT",
      description: "Zigbee devices through Zigbee2MQTT",
      icon: "Radio",
      status: "not_configured",
      configured: false,
      enabled: true,
      deviceCount: 0,
      offlineDeviceCount: 0,
      settings: [
        {
          key: "mqtt_url",
          label: "MQTT broker",
          type: "text",
          required: true,
          defaultValue: "mqtt://host.docker.internal:1883",
        },
        {
          key: "base_topic",
          label: "Base topic",
          type: "text",
          required: false,
          defaultValue: "zigbee2mqtt",
        },
      ],
      settingValues: {},
      ...over,
    };
  }

  beforeEach(() => {
    vi.mocked(api.startIntegration).mockClear();
  });

  it("lets the defaults be saved as they are", async () => {
    open(z2m());
    const save = screen.getByRole("button", { name: "Save and start" });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(save);
    expect(api.updateSettings).toHaveBeenCalledWith({
      "integration.zigbee2mqtt.mqtt_url": "mqtt://host.docker.internal:1883",
      "integration.zigbee2mqtt.base_topic": "zigbee2mqtt",
    });
  });

  it("saves the shown values before Start", async () => {
    open(z2m());
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(api.startIntegration).toHaveBeenCalledWith("zigbee2mqtt"));
    expect(api.updateSettings).toHaveBeenCalledWith({
      "integration.zigbee2mqtt.mqtt_url": "mqtt://host.docker.internal:1883",
      "integration.zigbee2mqtt.base_topic": "zigbee2mqtt",
    });
    const saved = vi.mocked(api.updateSettings).mock.invocationCallOrder[0];
    const started = vi.mocked(api.startIntegration).mock.invocationCallOrder[0];
    expect(saved).toBeLessThan(started);
  });

  it("keeps Save off when everything is already saved", () => {
    open(
      z2m({
        settingValues: { mqtt_url: "mqtt://192.168.1.42:1883", base_topic: "zigbee2mqtt" },
      }),
    );
    expect(
      (screen.getByRole("button", { name: "Save and start" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("keeps Save off on a connected plugin with unsaved optional defaults", () => {
    open(z2m({ status: "connected", settingValues: { mqtt_url: "mqtt://192.168.1.42:1883" } }));
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not start when the save fails", async () => {
    vi.mocked(api.updateSettings).mockRejectedValueOnce(new Error("boom"));
    open(z2m());
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(screen.getByText("boom")).toBeTruthy());
    expect(api.startIntegration).not.toHaveBeenCalled();
  });
});

// #1425: Save on a stopped integration only stored the settings; the user had
// to find the separate Start button. It now saves, then starts.
describe("IntegrationDrawer — Save and start (#1425)", () => {
  function esphome(over: Partial<IntegrationInfo> = {}): IntegrationInfo {
    return {
      id: "esphome",
      name: "ESPHome",
      description: "ESPHome nodes over the native API",
      icon: "Cpu",
      status: "not_configured",
      configured: false,
      enabled: true,
      deviceCount: 0,
      offlineDeviceCount: 0,
      settings: [
        { key: "host", label: "Host", type: "text", required: true },
        { key: "key", label: "Encryption key", type: "password", required: false },
      ],
      settingValues: { host: "" },
      ...over,
    };
  }

  beforeEach(() => {
    vi.mocked(api.startIntegration)
      .mockClear()
      .mockResolvedValue(undefined as never);
    vi.mocked(api.restartIntegration).mockClear();
  });

  // Restart (stop, then start): a disconnected or failed plugin may still hold
  // its connector, and a bare start would open a second one.
  it("saves, then starts a stopped integration once its required fields are filled", async () => {
    open(esphome());
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/Host/), "192.168.1.50");
    await userEvent.click(screen.getByRole("button", { name: "Save and start" }));
    await waitFor(() => expect(api.restartIntegration).toHaveBeenCalledWith("esphome"));
    expect(api.startIntegration).not.toHaveBeenCalled();
    const saved = vi.mocked(api.updateSettings).mock.invocationCallOrder[0];
    const started = vi.mocked(api.restartIntegration).mock.invocationCallOrder[0];
    expect(saved).toBeLessThan(started);
    expect(await screen.findByText("Configuration saved, integration started")).toBeTruthy();
  });

  it("shows the start error, with the settings saved", async () => {
    vi.mocked(api.restartIntegration).mockRejectedValueOnce(new Error("Host unreachable"));
    open(esphome({ status: "error" }));
    await userEvent.type(screen.getByLabelText(/Host/), "192.168.1.50");
    await userEvent.click(screen.getByRole("button", { name: "Save and start" }));
    expect(await screen.findByText("Host unreachable")).toBeTruthy();
    expect(api.updateSettings).toHaveBeenCalled();
  });

  it("only saves a disabled integration", async () => {
    open(esphome({ enabled: false, settingValues: { host: "" } }));
    await userEvent.type(screen.getByLabelText(/Host/), "192.168.1.50");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalled());
    expect(api.startIntegration).not.toHaveBeenCalled();
    expect(api.restartIntegration).not.toHaveBeenCalled();
  });

  it("speaks French", async () => {
    await i18n.changeLanguage("fr");
    open(esphome({ settingValues: { host: "192.168.1.50" } }));
    expect(screen.getByRole("button", { name: "Enregistrer et démarrer" })).toBeTruthy();
  });
});

describe("IntegrationDrawer, managed services (spec 238)", () => {
  const plugin = (over: Partial<IntegrationInfo> = {}) =>
    tesla({
      id: "zigbee2mqtt",
      name: "Zigbee2MQTT",
      supportsOAuth: false,
      status: "disconnected",
      settings: [
        { key: "mqtt_url", label: "Broker URL", type: "text", required: true },
        { key: "base_topic", label: "Base topic", type: "text", required: true },
      ],
      settingValues: { mqtt_url: "mqtt://sowel-mosquitto:1883", base_topic: "z2m" },
      ...over,
    });
  const show = (integration: IntegrationInfo) => {
    const ui = (i: IntegrationInfo) => (
      <MemoryRouter>
        <IntegrationDrawer integration={i} onClose={() => {}} onRefresh={() => {}} />
      </MemoryRouter>
    );
    const { rerender } = render(ui(integration));
    return (next: IntegrationInfo) => rerender(ui(next));
  };
  const field = (name: RegExp) => screen.getByLabelText(name) as HTMLInputElement;

  beforeEach(() => {
    vi.mocked(api.getServiceInstances).mockResolvedValue([instanceOf(mosquitto)]);
    vi.mocked(api.getPluginRequirements).mockResolvedValue([
      {
        capability: "mqtt-broker",
        optional: false,
        multiple: false,
        settings: ["mqtt_url"],
        instances: ["mosquitto-1"],
        differsFrom: [],
        met: true,
      },
    ]);
  });
  afterEach(() => {
    vi.mocked(api.getPluginRequirements).mockResolvedValue([]);
  });

  it("shows the settings a service fills read-only, and does not save them", async () => {
    show(plugin());
    expect(await screen.findByText(/Set by Mosquitto/)).toBeTruthy();
    expect(field(/Broker URL/).readOnly).toBe(true);
    await userEvent.type(field(/Base topic/), "2");
    await userEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(api.updateSettings).toHaveBeenCalledWith({
      "integration.zigbee2mqtt.base_topic": "z2m2",
    });
  });

  it("detaches it on demand", async () => {
    show(plugin());
    await userEvent.click(await screen.findByRole("button", { name: "Detach Mosquitto" }));
    expect(api.linkPluginRequirement).toHaveBeenCalledWith("zigbee2mqtt", "mqtt-broker", []);
  });

  it("keeps what was typed when the list is read again", async () => {
    const update = show(plugin());
    await userEvent.type(field(/Base topic/), "2");
    update(plugin({ status: "error" }));
    expect(field(/Base topic/).value).toBe("z2m2");
  });

  it("shows the address of the service after a detach, not one typed before it", async () => {
    const met = await api.getPluginRequirements("zigbee2mqtt");
    vi.mocked(api.getPluginRequirements).mockResolvedValue([{ ...met[0], instances: [] }]);
    const update = show(plugin({ settingValues: { mqtt_url: "", base_topic: "z2m" } }));
    await userEvent.type(field(/Broker URL/), "mqtt://old");
    await userEvent.type(field(/Base topic/), "2");
    vi.mocked(api.getPluginRequirements).mockResolvedValue(met);
    await userEvent.click(await screen.findByRole("button", { name: "Link to Mosquitto" }));
    expect(await screen.findByText(/Set by Mosquitto/)).toBeTruthy();
    update(plugin());
    vi.mocked(api.getPluginRequirements).mockResolvedValue([{ ...met[0], instances: [] }]);
    await userEvent.click(screen.getByRole("button", { name: "Detach Mosquitto" }));
    await waitFor(() => expect(field(/Broker URL/).readOnly).toBe(false));
    expect(field(/Broker URL/).value).toBe("mqtt://sowel-mosquitto:1883");
    expect(field(/Base topic/).value).toBe("z2m2");
  });

  it("keeps the settings locked when the needs cannot be read again", async () => {
    show(plugin());
    await screen.findByText(/Set by Mosquitto/);
    const reads = vi.mocked(api.getPluginRequirements).mock.calls.length;
    vi.mocked(api.getPluginRequirements).mockRejectedValue(new api.ApiError(0, "offline"));
    act(() => useServices.setState({ instances: [instanceOf(mosquitto)] }));
    await waitFor(() =>
      expect(vi.mocked(api.getPluginRequirements).mock.calls.length).toBeGreaterThan(reads),
    );
    await act(async () => {});
    expect(field(/Broker URL/).readOnly).toBe(true);
  });

  it("only shows them on a shadow copy", async () => {
    vi.mocked(api.getServiceAvailability).mockResolvedValue({
      ...available,
      available: false,
      reason: "shadow",
    });
    show(plugin());
    const detach = await screen.findByRole("button", { name: "Detach Mosquitto" });
    await waitFor(() => expect((detach as HTMLButtonElement).disabled).toBe(true));
    vi.mocked(api.getServiceAvailability).mockResolvedValue(available);
    useServices.setState({ availability: null });
  });

  it("names the service at fault, and starts it", async () => {
    show(
      plugin({
        statusDetail: "Mosquitto is stopped",
        serviceIssue: {
          instanceId: "mosquitto-1",
          name: "Mosquitto",
          state: "stopped",
          reason: null,
          action: "start",
        },
      }),
    );
    expect(screen.getByText("Mosquitto is stopped.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Start Mosquitto" }));
    expect(api.actOnService).toHaveBeenCalledWith("mosquitto-1", "start");
  });
});
