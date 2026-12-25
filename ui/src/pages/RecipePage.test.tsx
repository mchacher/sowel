import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { render, screen, userEvent, waitFor, within } from "../test-utils";
import i18n from "../i18n";
import * as api from "../api";
import { ApiError, PersonalPluginConfirmationRequiredError } from "../api";
import { useEquipments } from "../store/useEquipments";
import { useRecipes } from "../store/useRecipes";
import { useUpdates } from "../store/useUpdates";
import { useZones } from "../store/useZones";
import type {
  EquipmentWithDetails,
  PluginInfo,
  RecipeInfo,
  RecipeInstance,
  ZoneWithChildren,
} from "../types";
import { RecipePage } from "./RecipePage";

vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  getPlugins: vi.fn(),
  getRecipes: vi.fn(),
  getRecipeInstances: vi.fn(),
  createRecipeInstance: vi.fn(),
  deleteRecipeInstance: vi.fn(),
  enableRecipeInstance: vi.fn().mockResolvedValue(undefined),
  disableRecipeInstance: vi.fn().mockResolvedValue(undefined),
  uninstallPlugin: vi.fn().mockResolvedValue({ success: true }),
  enablePlugin: vi.fn().mockResolvedValue({ success: true }),
  updatePlugin: vi.fn(),
}));

const RECIPE: RecipeInfo = {
  id: "motion",
  name: "Motion light",
  description: "",
  slots: [
    { id: "zone", name: "Zone", description: "", type: "zone", required: true },
    {
      id: "lights",
      name: "Lights",
      description: "",
      type: "equipment",
      required: true,
      list: true,
      constraints: { equipmentType: "light_onoff" },
    },
    { id: "lux", name: "Light threshold", description: "", type: "number", required: false },
  ],
};
const pkg = (over: Partial<PluginInfo> = {}) =>
  ({
    manifest: {
      id: "motion",
      name: "Motion light",
      version: "1.1.2",
      description: "Lights on motion.",
      icon: "Lightbulb",
      type: "recipe",
      category: "lighting",
    },
    enabled: true,
    ...over,
  }) as PluginInfo;
const inst = (id: string, zone: string, enabled = true): RecipeInstance => ({
  id,
  recipeId: "motion",
  params: { zone, lights: [`lamp-${zone}`] },
  enabled,
  createdAt: "",
  state: {},
});
const zone = (id: string, children: ZoneWithChildren[] = []) =>
  ({ id, name: id, children }) as unknown as ZoneWithChildren;
const lamp = (zoneId: string) =>
  ({
    id: `lamp-${zoneId}`,
    name: `Lamp ${zoneId}`,
    type: "light_onoff",
    zoneId,
  }) as unknown as EquipmentWithDetails;

function Where() {
  const l = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <p>{`at ${l.pathname} ${JSON.stringify(l.state)}`}</p>
      <button onClick={() => navigate(-1)}>back</button>
    </>
  );
}
const open = (path = "/recipes/motion") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/recipes/:recipeId" element={<RecipePage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );

describe("RecipePage (spec 242)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUpdates.setState({ items: {} });
    void i18n.changeLanguage("en");
    useRecipes.setState({ recipes: [], instances: [] });
    useZones.setState({ tree: [zone("House", [zone("Hall"), zone("Bath"), zone("Attic")])] });
    useEquipments.setState({ equipments: [lamp("Hall"), lamp("Bath")] });
    vi.mocked(api.getPlugins).mockResolvedValue([pkg()]);
    vi.mocked(api.getRecipes).mockResolvedValue([RECIPE]);
    vi.mocked(api.disableRecipeInstance).mockResolvedValue(undefined as never);
    vi.mocked(api.getRecipeInstances).mockResolvedValue([
      inst("i-hall", "Hall"),
      inst("i-bath", "Bath"),
      inst("i-gone", "Gone"),
    ]);
  });

  it("switches one room alone", async () => {
    open();
    expect(await screen.findByText("Active in 2 rooms")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Hall" })).toHaveProperty("pathname", "/home/Hall");
    expect(screen.getByText("Deleted room")).toBeTruthy();
    await userEvent.click(screen.getByRole("switch", { name: /Hall, Lamp Hall/ }));
    expect(vi.mocked(api.disableRecipeInstance).mock.calls).toEqual([["i-hall"]]);
  });

  it("disables everywhere after a confirmation, reports a failure, deletes nothing", async () => {
    vi.mocked(api.disableRecipeInstance).mockImplementation(async (id) => {
      if (id === "i-hall") throw new Error("no");
      return undefined as never;
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Disable" }));
    expect(api.disableRecipeInstance).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Disable everywhere" }));
    expect((await screen.findByRole("alert")).textContent).toBe("1 could not be disabled.");
    expect(api.disableRecipeInstance).toHaveBeenCalledTimes(3);
    expect(api.deleteRecipeInstance).not.toHaveBeenCalled();
  });

  it("uninstalls only once confirmed, then goes back to the list", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Uninstall" }));
    let dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/2 rooms lose this automation. The settings are kept/)).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(api.uninstallPlugin).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Uninstall" }));
    dialog = within(screen.getByRole("dialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Uninstall" }));
    expect(await screen.findByText(/^at \/recipes /)).toBeTruthy();
    expect(api.uninstallPlugin).toHaveBeenCalledWith("motion");
  });

  it("asks for the new fingerprint of a personal recipe", async () => {
    vi.mocked(api.getPlugins).mockResolvedValue([
      pkg({ latestVersion: "1.2.0", source: "personal" }),
    ]);
    vi.mocked(api.updatePlugin)
      .mockRejectedValueOnce(
        Object.assign(Object.create(PersonalPluginConfirmationRequiredError.prototype), {
          repo: "me/x",
          owner: "me",
          version: "1.2.0",
          sha256: "abc",
        }),
      )
      .mockResolvedValue({ success: true });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Update to 1.2.0" }));
    await userEvent.click(await screen.findByRole("button", { name: "Trust and update" }));
    expect(vi.mocked(api.updatePlugin).mock.calls).toEqual([
      ["motion", {}],
      ["motion", { confirmed: true, expectedSha256: "abc" }],
    ]);
  });

  it("clears a failed personal update once the retry goes through", async () => {
    vi.mocked(api.getPlugins).mockResolvedValue([
      pkg({ latestVersion: "1.2.0", source: "personal" }),
    ]);
    vi.mocked(api.updatePlugin)
      .mockRejectedValueOnce(
        Object.assign(Object.create(PersonalPluginConfirmationRequiredError.prototype), {
          repo: "me/x",
          owner: "me",
          version: "1.2.0",
          sha256: "abc",
        }),
      )
      .mockRejectedValueOnce(new Error("Download failed"))
      .mockResolvedValue({ success: true });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Update to 1.2.0" }));
    await userEvent.click(await screen.findByRole("button", { name: "Trust and update" }));
    expect(await screen.findByText("Download failed")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Trust and update" }));
    await waitFor(() => expect(screen.queryByText("Download failed")).toBeNull());
  });

  it("explains an unknown, a disabled and an unloaded recipe", async () => {
    const { unmount } = open("/recipes/nope");
    expect(await screen.findByText("This recipe is not installed.")).toBeTruthy();
    unmount();

    vi.mocked(api.getPlugins).mockResolvedValue([pkg({ enabled: false })]);
    const second = open();
    await userEvent.click(await screen.findByRole("button", { name: "Enable" }));
    expect(api.enablePlugin).toHaveBeenCalledWith("motion");
    expect(screen.getByRole("button", { name: "Activate in a room" })).toHaveProperty(
      "disabled",
      true,
    );
    // Two enabled instances, yet nothing runs: no count, no switch to flip.
    expect(screen.queryByText(/Active in/)).toBeNull();
    for (const s of screen.getAllByRole("switch")) expect(s).toHaveProperty("disabled", true);
    second.unmount();

    vi.mocked(api.getPlugins).mockResolvedValue([pkg()]);
    vi.mocked(api.getRecipes).mockResolvedValue([]);
    open("/recipes/motion?activate=1");
    expect(await screen.findByText(/This recipe did not start/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens an instance's settings, and gives the focus back (spec 254)", async () => {
    open();
    const buttons = await screen.findAllByRole("button", { name: /^Settings: / });
    await userEvent.click(buttons[0]);
    const dialog = within(screen.getByRole("dialog", { name: "Settings of Motion light" }));
    // Removing and duplicating stay in the room.
    expect(dialog.queryByRole("button", { name: "Delete" })).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(buttons[0]);
  });

  describe("activation panel", () => {
    it("offers the rooms that fit, folds the optional fields, then opens the room", async () => {
      vi.mocked(api.createRecipeInstance).mockResolvedValue(inst("i-new", "Bath"));
      open("/recipes/motion?activate=1");
      const panel = within(await screen.findByRole("dialog"));
      const room = await panel.findByLabelText("Room");
      expect(
        within(room)
          .getAllByRole("option")
          .map((o) => o.textContent),
      ).toEqual(["Choose a room", "Hall", "Bath"]);
      expect(panel.getByRole("button", { name: "Activate" })).toHaveProperty("disabled", true);
      await userEvent.selectOptions(room, "Bath");
      const folded = panel.getByRole("button", { name: /^Advanced settings/ });
      expect(folded.getAttribute("aria-expanded")).toBe("false");
      expect(folded.textContent).toContain("Light threshold");

      // The only lamp of the room is picked already.
      expect(panel.getByRole("button", { name: /^Lights/ }).textContent).toContain("Lamp Bath");
      await userEvent.click(panel.getByRole("button", { name: "Activate" }));
      expect(await screen.findByText('at /home/Bath {"addedRecipeInstance":"i-new"}')).toBeTruthy();
      expect(vi.mocked(api.createRecipeInstance).mock.calls[0]).toEqual([
        "motion",
        { zone: "Bath", lights: ["lamp-Bath"], lux: "" },
      ]);
    });

    it("preselects the only room, and stays open on a refusal", async () => {
      useEquipments.setState({ equipments: [lamp("Bath")] });
      vi.mocked(api.createRecipeInstance).mockRejectedValue(
        new ApiError(400, "No motion sensor in zone"),
      );
      open("/recipes/motion?activate=1");
      const panel = within(await screen.findByRole("dialog"));
      expect(await panel.findByLabelText("Room")).toHaveProperty("value", "Bath");
      await userEvent.click(panel.getByRole("button", { name: "Activate" }));
      expect((await panel.findByRole("alert")).textContent).toBe("No motion sensor in zone");
      await waitFor(() =>
        expect(panel.getByRole("button", { name: "Activate" })).toHaveProperty("disabled", false),
      );
    });

    it("keeps what is typed when the tab comes back to the front", async () => {
      useEquipments.setState({ equipments: [lamp("Bath")] });
      open("/recipes/motion?activate=1");
      const panel = within(await screen.findByRole("dialog"));
      await panel.findByLabelText("Room");
      await userEvent.click(panel.getByRole("button", { name: /^Advanced settings/ }));
      await userEvent.type(panel.getByLabelText("Light threshold"), "40");
      const before = useRecipes.getState().recipes;
      vi.mocked(api.getRecipes).mockResolvedValue([{ ...RECIPE }]);
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(useRecipes.getState().recipes).not.toBe(before));
      expect(panel.getByLabelText("Light threshold")).toHaveProperty("value", "40");
    });

    it("leaves no history entry that opens it again", async () => {
      vi.mocked(api.createRecipeInstance).mockResolvedValue(inst("i-new", "Bath"));
      useEquipments.setState({ equipments: [lamp("Bath")] });
      open();
      const activate = async () =>
        userEvent.click(await screen.findByRole("button", { name: "Activate in a room" }));
      await activate();
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await activate();
      const panel = within(await screen.findByRole("dialog"));
      await userEvent.click(panel.getByRole("button", { name: "Activate" }));
      await userEvent.click(await screen.findByRole("button", { name: "back" }));
      expect(await screen.findByText("Active in 2 rooms")).toBeTruthy();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("says when no room can take it", async () => {
      useEquipments.setState({ equipments: [] });
      open("/recipes/motion?activate=1");
      expect(await screen.findByText("No room has the equipments this recipe needs.")).toBeTruthy();
    });
  });
});
