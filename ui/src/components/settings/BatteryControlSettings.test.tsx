import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, userEvent, waitFor } from "../../test-utils";
import { BatteryControlSettings } from "./BatteryControlSettings";
import { useBatteryControl } from "../../store/useBatteryControl";
import * as api from "../../api";
import type { BatteryControlView } from "../../types";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getBatteryControl: vi.fn(),
  updateSettings: vi.fn(),
}));

const OFF: BatteryControlView = {
  enabled: false,
  available: true,
  missing: null,
  reason: null,
  setpointW: null,
  limits: null,
  batteryId: "bat",
  settings: {
    maxDischargeW: null,
    maxChargeW: null,
    minLevel: 10,
    minCellVoltage: 3.1,
    discharge: "always",
    fullChargeDays: 14,
  },
  fullCharge: { lastAt: null, dueAt: null, missed: false },
  cells: null,
  accepts: { dischargeW: 900, chargeW: 2400 },
  offPeakHours: true,
};
const ON: BatteryControlView = {
  ...OFF,
  enabled: true,
  reason: "following",
  settings: { ...OFF.settings, maxDischargeW: 900, maxChargeW: 2400 },
};
const KEY = "energy.batteryControl.";
const saved = () => vi.mocked(api.updateSettings).mock.calls.map(([entries]) => entries);

async function show(view: BatteryControlView) {
  vi.mocked(api.getBatteryControl).mockResolvedValue(view);
  const { container } = render(<BatteryControlSettings />);
  await waitFor(() => expect(useBatteryControl.getState().control).toEqual(view));
  return container;
}

describe("BatteryControlSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useBatteryControl.setState({ control: null });
    vi.mocked(api.updateSettings).mockResolvedValue(undefined as never);
  });

  it.each(["battery", "order"] as const)("is not there without a %s", async (missing) => {
    const container = await show({ ...OFF, available: false, missing, accepts: null });
    expect(container.innerHTML).toBe("");
  });

  it("is not there with an engine that has no such route", async () => {
    vi.mocked(api.getBatteryControl).mockRejectedValue(new Error("404"));
    const { container } = render(<BatteryControlSettings />);
    await waitFor(() => expect(api.getBatteryControl).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });

  it("without a grid meter, says so and offers no switch", async () => {
    await show({ ...OFF, available: false, missing: "meter", accepts: null });
    screen.getByText(/no main energy meter/);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });

  it("asks for the maker's own management to go, turns on, then says what it does", async () => {
    await show(OFF);
    screen.getByText(/First turn off the battery's energy management/);
    vi.mocked(api.getBatteryControl).mockResolvedValue(ON);
    await userEvent.click(screen.getByRole("switch"));
    expect(saved()).toEqual([{ [KEY + "enabled"]: "true" }]);
    await screen.findByText("Run by Sowel, follows the house");
  });

  it("turned off, says that the battery waits for its maker's app", async () => {
    await show(ON);
    vi.mocked(api.getBatteryControl).mockResolvedValue(OFF);
    await userEvent.click(screen.getByRole("switch"));
    await screen.findByText(/It now waits for its maker's app/);
  });

  it("can be turned off when something is missing", async () => {
    await show({ ...ON, available: false, missing: "meter", reason: null });
    await userEvent.click(screen.getByRole("switch"));
    expect(saved()).toEqual([{ [KEY + "enabled"]: "false" }]);
  });

  it("shows what the battery accepts and saves a power brought within it", async () => {
    await show(ON);
    const field = screen.getByRole<HTMLInputElement>("spinbutton", {
      name: "Maximum charge power (W)",
    });
    expect(field.value).toBe("2400");
    fireEvent.change(field, { target: { value: "5000" } });
    fireEvent.blur(field);
    expect(saved()).toEqual([]);
    fireEvent.change(field, { target: { value: "20" } });
    fireEvent.blur(field);
    await waitFor(() => expect(saved()).toEqual([{ [KEY + "maxChargeW"]: "50" }]));
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.blur(field);
    expect(field.value).toBe("2400");
    expect(saved()).toHaveLength(1);
  });

  it("offers peak hours only with such a tariff", async () => {
    await show(ON);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Discharge" }), "peak");
    expect(saved()).toEqual([{ [KEY + "discharge"]: "peak" }]);
  });

  it("offers no peak hours without such a tariff", async () => {
    await show({ ...ON, offPeakHours: false });
    expect(screen.queryByRole("combobox", { name: "Discharge" })).toBeNull();
  });

  it("says that a change was refused", async () => {
    const container = await show(ON);
    vi.mocked(api.updateSettings).mockRejectedValue(new Error("Refused"));
    await userEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(container.querySelector(".text-error")).not.toBeNull());
  });

  it("puts back the value kept by the server after a refusal", async () => {
    await show(ON);
    vi.mocked(api.updateSettings).mockRejectedValue(new Error("Refused"));
    const field = () => screen.getByRole<HTMLInputElement>("spinbutton", { name: /discharge/ });
    fireEvent.change(field(), { target: { value: "500" } });
    fireEvent.blur(field());
    await waitFor(() => expect(field().value).toBe("900"));
  });

  it("stays, with its error, when the connection drops", async () => {
    const container = await show(ON);
    vi.mocked(api.updateSettings).mockRejectedValue(new Error("down"));
    vi.mocked(api.getBatteryControl).mockRejectedValue(new Error("down"));
    await userEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(container.querySelector(".text-error")).not.toBeNull());
    screen.getByRole("switch");
  });

  it("a ceiling lowered by the battery does not change the owner's maximum by itself", async () => {
    await show({ ...ON, accepts: { dischargeW: 300, chargeW: 2400 } });
    const field = screen.getByRole<HTMLInputElement>("spinbutton", { name: /discharge/ });
    expect(field.value).toBe("900");
    fireEvent.blur(field);
    expect(saved()).toEqual([]);
  });

  it("offers the minimum cell voltage only with a battery that gives its cells (spec 275)", async () => {
    await show({ ...ON, cells: { minV: 3.21, maxV: 3.24 } });
    const field = screen.getByRole<HTMLInputElement>("spinbutton", {
      name: "Minimum cell voltage (V)",
    });
    expect(field.value).toBe("3.1");
    fireEvent.change(field, { target: { value: "3.0549" } });
    fireEvent.blur(field);
    await waitFor(() => expect(saved()).toEqual([{ [KEY + "minCellVoltage"]: "3.05" }]));
    fireEvent.change(field, { target: { value: "2" } });
    fireEvent.blur(field);
    await waitFor(() => expect(saved()).toHaveLength(2));
    expect(saved()[1]).toEqual({ [KEY + "minCellVoltage"]: "2.9" });
  });

  it("does not offer it without", async () => {
    await show(ON);
    expect(screen.queryByRole("spinbutton", { name: /cell/ })).toBeNull();
  });

  it("sets how often it is charged to 100 %, and says when (spec 275)", async () => {
    const lastAt = "2026-06-01T12:00:00.000Z";
    const dueAt = "2999-06-15T12:00:00.000Z";
    await show({ ...ON, fullCharge: { lastAt, dueAt, missed: false } });
    screen.getByText(/Last full on Jun 1, 2026\. Next full charge from Jun 15, 2999/);
    const often = screen.getByRole<HTMLSelectElement>("combobox", { name: "Full charge" });
    expect(often.value).toBe("14");
    await userEvent.selectOptions(often, "never");
    expect(saved()).toEqual([{ [KEY + "fullChargeDays"]: "never" }]);
  });

  it("due at once, given up, or never", async () => {
    await show(ON);
    screen.getByText("Full charge in the next off-peak hours, at night without them.");
    useBatteryControl.setState({
      control: { ...ON, fullCharge: { lastAt: null, dueAt: "2999-06-15T12:00:00Z", missed: true } },
    });
    await screen.findByText(/did not reach 100%/);
    useBatteryControl.setState({ control: { ...ON, reason: "full-charge" } });
    await waitFor(() => expect(screen.queryByText(/Full charge in/)).toBeNull());
    useBatteryControl.setState({
      control: { ...ON, settings: { ...ON.settings, fullChargeDays: null } },
    });
    await waitFor(() => expect(screen.queryByText(/ull charge (in|from)/)).toBeNull());
  });

  it.each([
    ["full-charge", /to set its level right/],
    ["nearly-empty", /gives less and less/],
    ["low-voltage", /it is empty, whatever/],
    ["self-charge", /Sowel did not ask for it/],
  ] as const)("says %s", async (reason, words) => {
    await show({ ...ON, reason });
    screen.getByText(words);
  });
});
