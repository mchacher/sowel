import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { render, screen, userEvent } from "../../test-utils";
import i18n from "../../i18n";
import { useUiState } from "../../store/useUiState";
import { useWebSocket } from "../../store/useWebSocket";
import { useZones } from "../../store/useZones";
import type { ZoneWithChildren } from "../../types";
import { AppLayout } from "./AppLayout";

// The burger of a room's history page did nothing: the drawer it opens was
// rendered by HomePage only. The whole layout is mounted, that is where it broke.

const zone = (id: string, name: string) =>
  ({ id, name, children: [] }) as unknown as ZoneWithChildren;

function HistoryPage() {
  const navigate = useNavigate();
  return <button onClick={() => navigate("/home/bedroom")}>back to the room</button>;
}

function renderHistory() {
  render(
    <MemoryRouter initialEntries={["/home/bedroom/history"]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/home/:zoneId/history" element={<HistoryPage />} />
          <Route path="/home/bedroom" element={<p>bedroom page</p>} />
          <Route path="/home/kitchen" element={<p>kitchen page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

const burger = () => screen.getByRole("button", { name: "Open zones" });

describe("MobileZoneDrawer", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
    // No backend: every request stays pending, the stores keep what is set here.
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    useWebSocket.setState({ connect: () => {}, disconnect: () => {} });
    useZones.setState({ tree: [zone("bedroom", "Bedroom"), zone("kitchen", "Kitchen")] });
    useUiState.setState({ zoneDrawerOpen: false });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("opens from the burger of a room's history page, and goes to the chosen room", async () => {
    renderHistory();
    await userEvent.click(burger());
    expect(useUiState.getState().zoneDrawerOpen).toBe(true);
    await userEvent.click(screen.getAllByRole("button", { name: "Kitchen" }).at(-1)!);
    expect(screen.getByText("kitchen page")).toBeTruthy();
    expect(useUiState.getState().zoneDrawerOpen).toBe(false);
  });

  it("closes when the page changes under it", async () => {
    renderHistory();
    await userEvent.click(burger());
    await userEvent.click(screen.getByText("back to the room"));
    expect(screen.getByText("bedroom page")).toBeTruthy();
    expect(useUiState.getState().zoneDrawerOpen).toBe(false);
  });
});
