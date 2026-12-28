import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "../../test-utils";
import i18n from "../../i18n";
import * as api from "../../api";
import { AddBindingModal } from "./AddBindingModal";
import { DeviceSelector } from "./DeviceSelector";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getDevices: vi.fn(),
}));

const relay = (name: string, measuresOnly?: boolean) => ({
  id: name,
  name,
  status: "online",
  measuresOnly,
  data: ["power1", "power2"].map((key) => ({
    id: key,
    key,
    category: "on_off_state",
    type: "enum",
  })),
  orders: ["power1", "power2"].map((key) => ({
    id: `o-${key}`,
    key,
    category: "toggle_power",
    type: "enum",
    enumValues: ["ON", "OFF"],
  })),
});

const onCandidate = vi.fn();
function Selector() {
  const [ids, setIds] = useState<string[]>([]);
  return (
    <DeviceSelector
      equipmentType="switch"
      selectedDeviceIds={ids}
      onSelectionChange={setIds}
      onCandidateChange={onCandidate}
    />
  );
}

describe("the pickers and a device in measures only (spec 263)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    void i18n.changeLanguage("en");
    vi.mocked(api.getDevices).mockResolvedValue([relay("Plain"), relay("Measured", true)] as never);
  });

  it("is not listed for a plug, and still asks which channel once shown", async () => {
    render(<Selector />);
    await screen.findByText("Plain");
    expect(screen.queryByText("Measured")).toBeNull();
    fireEvent.click(screen.getByText(i18n.t("deviceSelector.showAll")));
    fireEvent.click(screen.getByText("Measured"));
    expect(screen.getByText(i18n.t("deviceSelector.pickChannel"))).toBeTruthy();
    fireEvent.click(screen.getAllByRole("radio")[1]);
    expect(onCandidate).toHaveBeenLastCalledWith({ Measured: "power2" });
  });

  it.each([
    ["order", false],
    ["data", true],
  ] as const)("when adding a binding of kind %s, is listed: %s", async (mode, listed) => {
    render(<AddBindingModal mode={mode} onAdd={vi.fn()} onClose={vi.fn()} existingAliases={[]} />);
    await screen.findByText("Plain");
    expect(screen.queryByText("Measured") !== null).toBe(listed);
  });
});
