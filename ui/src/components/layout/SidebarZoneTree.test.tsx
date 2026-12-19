import { describe, it, expect, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test-utils";
import i18n from "../../i18n";
import { useZones } from "../../store/useZones";
import { ROOT_ZONE_ID } from "../../lib/constants";
import type { ZoneWithChildren } from "../../types";
import { SidebarZoneTree } from "./SidebarZoneTree";

// #1415: opening the "Home" entry swapped its label for the root zone's stored
// name, seeded « Maison » even with the interface in English.

function zone(id: string, name: string, children: ZoneWithChildren[] = []): ZoneWithChildren {
  return {
    id,
    name,
    parentId: null,
    icon: "home",
    displayOrder: 0,
    createdAt: "2026-12-18T22:51:05Z",
    updatedAt: "2026-12-18T22:51:05Z",
    children,
  } as ZoneWithChildren;
}

function renderTree() {
  return render(
    <MemoryRouter initialEntries={["/home"]}>
      <SidebarZoneTree collapsed={false} />
    </MemoryRouter>,
  );
}

describe("SidebarZoneTree", () => {
  beforeEach(() => {
    useZones.setState({
      tree: [zone(ROOT_ZONE_ID, "Maison", [zone("room-1", "Kitchen")])],
      fetchZones: async () => {},
    });
  });

  it("labels the root zone like the closed Home entry, in the interface language", async () => {
    await i18n.changeLanguage("en");
    renderTree();
    expect(screen.getByText("Home")).toBeTruthy();
    expect(screen.queryByText("Maison")).toBeNull();
    expect(screen.getByText("Kitchen")).toBeTruthy();
  });

  it("ignores a renamed root zone", async () => {
    await i18n.changeLanguage("fr");
    useZones.setState({ tree: [zone(ROOT_ZONE_ID, "Casa")] });
    renderTree();
    expect(screen.getByText("Maison")).toBeTruthy();
    expect(screen.queryByText("Casa")).toBeNull();
  });
});
