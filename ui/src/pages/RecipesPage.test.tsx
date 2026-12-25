import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { render, screen, userEvent, waitFor, within } from "../test-utils";
import i18n from "../i18n";
import * as api from "../api";
import { CommunityPluginConfirmationRequiredError } from "../api";
import { useZones } from "../store/useZones";
import { useRecipes } from "../store/useRecipes";
import { forgetUpdateCheck } from "../store/useUpdateCheck";
import type { PluginInfo, PluginManifest, RecipeInstance, ZoneWithChildren } from "../types";
import { refreshPluginUpdateCount } from "../components/layout/usePluginUpdates";
import { RecipesPage } from "./RecipesPage";

vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  getPlugins: vi.fn(),
  getPluginStore: vi.fn(),
  getPluginSources: vi.fn().mockResolvedValue([]),
  refreshPluginStore: vi.fn(),
  getServiceAvailability: vi.fn(),
  getServiceCatalog: vi.fn().mockResolvedValue([]),
  getServiceInstances: vi.fn().mockResolvedValue([]),
  getRecipes: vi.fn().mockResolvedValue([]),
  getRecipeInstances: vi.fn(),
  installPlugin: vi.fn(),
}));

const manifest = (id: string, over: Partial<PluginManifest> = {}): PluginManifest => ({
  id,
  name: id,
  version: "1.0.0",
  description: `About ${id}`,
  icon: "Lightbulb",
  type: "recipe",
  category: "lighting",
  repo: `mchacher/sowel-recipe-${id}`,
  ...over,
});
const pkg = (id: string, over: Partial<PluginInfo> = {}) =>
  ({ manifest: manifest(id), enabled: true, ...over }) as PluginInfo;
const inst = (id: string, recipeId: string, zone: string, enabled = true): RecipeInstance => ({
  id,
  recipeId,
  params: { zone },
  enabled,
  createdAt: "",
  state: {},
});
const zone = (id: string, children: ZoneWithChildren[] = []) =>
  ({ id, name: id, children }) as unknown as ZoneWithChildren;

function Where() {
  const l = useLocation();
  return <p>{`at ${l.pathname}${l.search}`}</p>;
}
const open = (path = "/recipes") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/recipes" element={<RecipesPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );

describe("RecipesPage (spec 242)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    void i18n.changeLanguage("en");
    forgetUpdateCheck();
    vi.mocked(api.refreshPluginStore).mockImplementation(async () => ({
      count: 1,
      source: "remote",
      checkedAt: new Date().toISOString(),
      skipped: false,
    }));
    useRecipes.setState({ recipes: [], instances: [] });
    useZones.setState({
      tree: [
        zone(
          "House",
          ["Cellar", "Hall", "Bath", "Attic"].map((z) => zone(z)),
        ),
      ],
    } as never);
    vi.mocked(api.getPluginStore).mockResolvedValue([]);
    vi.mocked(api.getPlugins).mockResolvedValue([
      pkg("motion"),
      pkg("dimmer"),
      pkg("switch"),
      pkg("gate"),
      pkg("socket", { enabled: false }),
      pkg("zigbee", { manifest: manifest("zigbee", { type: "integration" }) }),
    ]);
    vi.mocked(api.getRecipeInstances).mockResolvedValue([
      inst("1", "motion", "Attic"),
      inst("2", "motion", "Cellar"),
      inst("3", "motion", "Hall"),
      inst("4", "motion", "Bath"),
      inst("5", "dimmer", "Bath", false),
      inst("6", "gate", "Gone"),
    ]);
  });

  it("says where each installed recipe runs, or why it does not", async () => {
    open();
    const row = async (name: RegExp) => within(await screen.findByRole("link", { name }));
    const motion = await row(/motion/);
    expect(motion.getByText("Cellar, Hall, Bath, 1 other")).toBeTruthy();
    expect(motion.getByText("4 active")).toBeTruthy();
    const dimmer = await row(/dimmer/);
    expect(dimmer.getByText("Bath")).toBeTruthy();
    expect(dimmer.getByText("Paused")).toBeTruthy();
    expect((await row(/gate/)).getByText("Deleted room")).toBeTruthy();
    const idle = await row(/switch/);
    expect(idle.getByText("No room yet")).toBeTruthy();
    expect(idle.getByText("Not used")).toBeTruthy();
    expect((await row(/socket/)).getByText("Disabled")).toBeTruthy();
    expect(screen.queryByText("zigbee")).toBeNull();
    expect(screen.getByRole("link", { name: /motion/ })).toHaveProperty(
      "pathname",
      "/recipes/motion",
    );
  });

  it("filters by the search and says when nothing matches", async () => {
    open();
    const field = await screen.findByPlaceholderText("Search recipes...");
    await screen.findByText("motion");
    await userEvent.type(field, "dimm");
    expect(screen.queryByText("motion")).toBeNull();
    await userEvent.type(field, "zzz");
    expect(screen.getByText('No recipe matches "dimmzzz"')).toBeTruthy();
  });

  it("installs from the store, then opens the recipe to choose a room", async () => {
    vi.mocked(api.getPluginStore).mockResolvedValue([manifest("timer"), manifest("motion")]);
    vi.mocked(api.installPlugin).mockResolvedValue({ success: true });
    open("/recipes?tab=catalogue");
    const buttons = await screen.findAllByRole("button", { name: "Install and choose a room" });
    expect(buttons).toHaveLength(1); // the installed one is not offered again
    await userEvent.click(buttons[0]);
    expect(await screen.findByText("at /recipes/timer?activate=1")).toBeTruthy();
  });

  it("asks before a community recipe, and opens a personal one under its real id", async () => {
    vi.mocked(api.getPluginStore).mockResolvedValue([manifest("me/sowel-recipe-x")]);
    vi.mocked(api.installPlugin)
      .mockRejectedValueOnce(
        Object.assign(Object.create(CommunityPluginConfirmationRequiredError.prototype), {
          owner: "someone",
        }),
      )
      .mockResolvedValueOnce({ success: true, manifest: manifest("real-id") });
    open("/recipes?tab=catalogue");
    await userEvent.click(await screen.findByRole("button", { name: "Install and choose a room" }));
    await userEvent.click(await screen.findByRole("button", { name: "Install anyway" }));
    expect(vi.mocked(api.installPlugin).mock.calls.map((c) => c[1])).toEqual([false, true]);
    expect(await screen.findByText("at /recipes/real-id?activate=1")).toBeTruthy();
  });

  it("does not move the user when an install ends after they left the store", async () => {
    vi.mocked(api.getPluginStore).mockResolvedValue([manifest("timer")]);
    let finish = () => {};
    vi.mocked(api.installPlugin).mockReturnValue(
      new Promise((resolve) => (finish = () => resolve({ success: true }))),
    );
    open("/recipes?tab=catalogue");
    await userEvent.click(await screen.findByRole("button", { name: "Install and choose a room" }));
    await userEvent.click(screen.getByRole("button", { name: /^Installed/ }));
    const reads = vi.mocked(api.getPlugins).mock.calls.length;
    finish();
    await waitFor(() => expect(vi.mocked(api.getPlugins).mock.calls.length).toBeGreaterThan(reads));
    expect(screen.queryByText(/^at /)).toBeNull();
  });

  it("shows why an install was refused", async () => {
    vi.mocked(api.getPluginStore).mockResolvedValue([manifest("timer")]);
    vi.mocked(api.installPlugin).mockRejectedValue(new Error("Checksum mismatch"));
    open("/recipes?tab=catalogue");
    await userEvent.click(await screen.findByRole("button", { name: "Install and choose a room" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Checksum mismatch");
  });

  it("looks for updates when it opens, and shows the one it finds (spec 249)", async () => {
    vi.mocked(api.refreshPluginStore).mockImplementation(async () => {
      vi.mocked(api.getPlugins).mockResolvedValue([pkg("motion", { latestVersion: "2.0.0" })]);
      return { count: 1, source: "remote", checkedAt: new Date().toISOString(), skipped: false };
    });
    open();
    expect(await screen.findByText("motion, version 2.0.0")).toBeTruthy();
    expect(screen.getByText(/^Updates checked/)).toBeTruthy();
    expect(api.refreshPluginStore).toHaveBeenCalledWith(true);
  });

  it("left open, follows the count of the menu (spec 249)", async () => {
    open();
    await screen.findByText(/^Everything is up to date/);
    vi.mocked(api.getPlugins).mockResolvedValue([pkg("motion", { latestVersion: "2.0.0" })]);
    refreshPluginUpdateCount();
    expect(await screen.findByText("motion, version 2.0.0")).toBeTruthy();
  });
});
