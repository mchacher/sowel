import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { act, render, screen, userEvent, waitFor } from "../../test-utils";
import type { CameraNotify as Setting, DetectionKind } from "../../types";

const api = vi.hoisted(() => ({ updateEquipment: vi.fn(), getPushSubscriptions: vi.fn() }));
vi.mock("../../api", () => api);

import { CameraNotify } from "./CameraNotify";

const NETATMO: DetectionKind[] = ["person", "animal", "vehicle"];
const ALL: Setting = { kinds: NETATMO, throttleMs: 300_000 };

function show(setting: Setting | null | undefined, kinds = NETATMO) {
  // The page: it reads the camera again once told, and may see others change it.
  const page = { onUpdated: vi.fn(), set: vi.fn<(read: Setting | null | undefined) => void>() };
  function Page() {
    const [read, setRead] = useState(setting);
    page.set.mockImplementation(setRead);
    page.onUpdated.mockImplementation(async () => setRead(lastSaved()?.[1].cameraNotify));
    return (
      <MemoryRouter>
        <CameraNotify equipmentId="cam" setting={read} kinds={kinds} onUpdated={page.onUpdated} />
      </MemoryRouter>
    );
  }
  render(<Page />);
  return page;
}
const theSwitch = () => screen.getByRole("switch");
const lastSaved = () => api.updateEquipment.mock.lastCall;

describe("CameraNotify (spec 251)", () => {
  beforeEach(() => {
    api.updateEquipment.mockReset().mockResolvedValue({});
    api.getPushSubscriptions.mockReset().mockResolvedValue([{ id: "phone" }]);
  });

  it("is off at first, and turning it on tells of everything the camera sees", async () => {
    const { onUpdated } = show(undefined);
    expect(theSwitch().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("combobox")).toBeNull();

    await userEvent.click(theSwitch());
    expect(lastSaved()).toEqual(["cam", { cameraNotify: ALL }]);
    expect(theSwitch().getAttribute("aria-checked")).toBe("true");
    expect(screen.getAllByRole("button")).toHaveLength(3);
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
  });

  it("changes the kinds and the delay, and is off once no kind is left", async () => {
    show({ kinds: ["person"], throttleMs: 300_000 });
    const [person, animal] = screen.getAllByRole("button");
    await userEvent.click(animal);
    expect(lastSaved()).toEqual([
      "cam",
      { cameraNotify: { kinds: ["person", "animal"], throttleMs: 300_000 } },
    ]);
    await userEvent.selectOptions(screen.getByRole("combobox"), "15");
    expect(lastSaved()?.[1].cameraNotify.throttleMs).toBe(900_000);
    await userEvent.click(animal);
    await userEvent.click(person);
    expect(lastSaved()).toEqual(["cam", { cameraNotify: null }]);
  });

  it("offers no choice of kind on a camera that only sees movements", () => {
    show({ kinds: ["movement"], throttleMs: 300_000 }, ["movement"]);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("combobox")).not.toBeNull();
  });

  it("follows another person who turns it off", async () => {
    const page = show(undefined);
    await userEvent.click(theSwitch());
    await waitFor(() => expect(page.onUpdated).toHaveBeenCalled());
    await act(async () => page.set(undefined));
    expect(theSwitch().getAttribute("aria-checked")).toBe("false");
  });

  it("keeps every quick press, in order", async () => {
    let answer = () => {};
    api.updateEquipment.mockImplementationOnce(() => new Promise<void>((r) => (answer = r)));
    show(ALL);
    const [, animal, vehicle] = screen.getAllByRole("button");
    await userEvent.click(animal);
    await userEvent.click(vehicle);
    expect(api.updateEquipment).toHaveBeenCalledTimes(1);
    answer();
    await waitFor(() => expect(api.updateEquipment).toHaveBeenCalledTimes(2));
    expect(lastSaved()?.[1].cameraNotify.kinds).toEqual(["person"]);
    expect(vehicle.getAttribute("aria-pressed")).toBe("false");
  });

  it("goes back and says why when Sowel refuses", async () => {
    api.updateEquipment.mockRejectedValueOnce(new Error("refused"));
    show(undefined);
    await userEvent.click(theSwitch());
    await screen.findByRole("alert");
    expect(theSwitch().getAttribute("aria-checked")).toBe("false");
  });

  it("says when none of the user's devices can receive them", async () => {
    api.getPushSubscriptions.mockResolvedValue([]);
    show(ALL);
    expect((await screen.findByRole("link")).getAttribute("href")).toBe("/settings");
  });
});
