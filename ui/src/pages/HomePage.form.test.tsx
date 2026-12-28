/** The equipment form is a chunk of its own, fetched at the first press of the button. */
import { beforeEach, expect, it, vi } from "vitest";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { act, fireEvent, render, screen, within } from "../test-utils";

const chunk = vi.hoisted(() => ({ arrive: () => {}, arrived: Promise.resolve() }));
vi.mock("../components/equipments/EquipmentForm", async (original) => {
  await chunk.arrived;
  return original();
});
vi.mock("../hooks/useWsSubscription", () => ({ useWsSubscription: () => {} }));

beforeEach(async () => {
  chunk.arrived = new Promise<void>((resolve) => (chunk.arrive = resolve));
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  // The page remembers that the form is here: each test loads it anew.
  vi.resetModules();
  const [{ HomePage }, { useZones }, { useEquipments }, { useAuth }] = await Promise.all([
    import("./HomePage"),
    import("../store/useZones"),
    import("../store/useEquipments"),
    import("../store/useAuth"),
  ]);
  const zone = (id: string, name: string) => ({ id, name, parentId: null, children: [] });
  useZones.setState({
    tree: [zone("garage", "Garage"), zone("cellar", "Cellar")] as never,
    loading: false,
  });
  useEquipments.setState({ equipments: [], loading: false });
  useAuth.setState({ user: { id: "u", role: "admin" } as never });
  render(
    <MemoryRouter initialEntries={["/home/garage"]}>
      <Link to="/home/cellar">to the cellar</Link>
      <Link to="/home/garage">to the garage</Link>
      <Routes>
        <Route path="/home/:zoneId" element={<HomePage />} />
      </Routes>
    </MemoryRouter>,
  );
});

/** The one of the panel's header, then the one of the empty room. */
const addButtons = () => screen.getAllByRole("button", { name: "Create equipment" });
const busy = () => addButtons().map((button) => button.getAttribute("aria-busy"));
const spinning = () => addButtons().map((button) => !!button.querySelector(".animate-spin"));
const title = () => screen.queryByRole("heading", { name: "Create equipment" });
const form = () => within(title()!.closest<HTMLElement>(".fixed")!);
const chosenZone = () => form().getAllByRole<HTMLSelectElement>("combobox")[1]!.value;

it.each([0, 1])(
  "keeps the page while the form arrives, says so, then opens it as before (button %i)",
  async (pressed) => {
    expect(busy()).toEqual(["false", "false"]);

    fireEvent.click(addButtons()[pressed]!);
    expect(busy()).toEqual(["true", "true"]);
    expect(spinning()).toEqual([true, true]);
    expect(title()).toBeNull();
    expect(screen.getByRole("heading", { name: "Garage" })).toBeTruthy();

    chunk.arrive();
    await screen.findByRole("heading", { name: "Create equipment" });
    expect(busy()).toContain("false");
    expect(busy()).not.toContain("true");
    expect(chosenZone()).toBe("garage");
    expect(document.activeElement).toBe(form().getByRole("textbox"));

    // From then on it opens within the press.
    fireEvent.click(form().getByRole("button", { name: "Cancel" }));
    expect(title()).toBeNull();
    fireEvent.click(addButtons()[pressed]!);
    expect(title()).not.toBeNull();
    expect(document.activeElement).toBe(form().getByRole("textbox"));
  },
);

it("drops the request when the room changes before the form arrives", async () => {
  fireEvent.click(addButtons()[0]!);
  fireEvent.click(screen.getByText("to the cellar"));
  expect(await screen.findByRole("heading", { name: "Cellar" })).toBeTruthy();
  expect(busy()).toEqual(["false", "false"]);

  await act(async () => {
    chunk.arrive();
    await vi.dynamicImportSettled();
  });
  expect(title()).toBeNull();

  fireEvent.click(addButtons()[0]!);
  expect(await screen.findByRole("heading", { name: "Create equipment" })).toBeTruthy();
  expect(chosenZone()).toBe("cellar");

  // Nor does an open form follow to another room, or wait in its own.
  fireEvent.click(screen.getByText("to the garage"));
  expect(await screen.findByRole("heading", { name: "Garage" })).toBeTruthy();
  expect(title()).toBeNull();
  fireEvent.click(screen.getByText("to the cellar"));
  expect(await screen.findByRole("heading", { name: "Cellar" })).toBeTruthy();
  expect(title()).toBeNull();
});
