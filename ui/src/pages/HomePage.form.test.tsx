/** The equipment form is a chunk of its own, fetched at the first press of the button. */
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { fireEvent, render, screen, within } from "../test-utils";
import { useAuth } from "../store/useAuth";
import { useEquipments } from "../store/useEquipments";
import { useZones } from "../store/useZones";
import type { ZoneWithChildren } from "../types";
import { HomePage } from "./HomePage";

const chunk = vi.hoisted(() => {
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  return { arrive, arrived };
});
vi.mock("../components/equipments/EquipmentForm", async (original) => {
  await chunk.arrived;
  return original();
});
vi.mock("../hooks/useWsSubscription", () => ({ useWsSubscription: () => {} }));

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const zone = { id: "z", name: "Garage", parentId: null, children: [] };
  useZones.setState({ tree: [zone as unknown as ZoneWithChildren], loading: false });
  useEquipments.setState({ equipments: [], loading: false });
  useAuth.setState({ user: { id: "u", role: "admin" } as never });
});

it("keeps the page while the form arrives, says so, then opens it as before", async () => {
  render(
    <MemoryRouter initialEntries={["/home/z"]}>
      <Routes>
        <Route path="/home/:zoneId" element={<HomePage />} />
      </Routes>
    </MemoryRouter>,
  );
  const add = screen.getAllByRole("button", { name: "Create equipment" })[0]!;
  const busy = () => add.getAttribute("aria-busy");
  const title = () => screen.queryByRole("heading", { name: "Create equipment" });
  expect(busy()).toBe("false");

  fireEvent.click(add);
  expect(busy()).toBe("true");
  expect(title()).toBeNull();
  expect(screen.getAllByText("Garage").length).toBeGreaterThan(0);

  chunk.arrive();
  const form = (await screen.findByRole("heading", { name: "Create equipment" })).closest(
    ".fixed",
  )!;
  expect(busy()).toBe("false");
  const [, zone] = within(form as HTMLElement).getAllByRole<HTMLSelectElement>("combobox");
  expect(zone!.value).toBe("z");
  expect(document.activeElement).toBe(within(form as HTMLElement).getByRole("textbox"));

  // From then on it opens within the press.
  fireEvent.click(within(form as HTMLElement).getByRole("button", { name: "Cancel" }));
  expect(title()).toBeNull();
  fireEvent.click(add);
  expect(title()).not.toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("textbox"));
});
