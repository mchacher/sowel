import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "../../test-utils";
import i18n from "../../i18n";
import { UpdateAllBanner } from "./UpdateAllBanner";
import * as api from "../../api";
import { useUpdates } from "../../store/useUpdates";
import type { PluginInfo, PackageSource } from "../../types";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  updatePlugin: vi.fn().mockResolvedValue({ success: true }),
}));

// Issue #749 — the old row layout had nowhere to express a bulk update.

function plugin(
  id: string,
  latestVersion?: string,
  source: PackageSource = "registry",
): PluginInfo {
  return {
    manifest: {
      id,
      name: id,
      version: "1.0.0",
      description: "",
      icon: "Cpu",
      type: "integration",
    },
    enabled: true,
    installedAt: "2026-01-01T00:00:00.000Z",
    status: "connected",
    deviceCount: 0,
    offlineDeviceCount: 0,
    latestVersion,
    source,
  };
}

describe("UpdateAllBanner (#749)", () => {
  beforeEach(() => {
    useUpdates.setState({ items: {} });
    vi.clearAllMocks();
    void i18n.changeLanguage("en");
  });

  // The bulk-update tests drive the clock themselves: the component waits
  // 1.5s for the restarted plugins before refreshing, and `waitFor` and
  // `userEvent` both poll on real timers, so they deadlock under fake ones.
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays hidden when nothing is pending", () => {
    const { container } = render(
      <UpdateAllBanner plugins={[plugin("a"), plugin("b")]} lang="en" onRefresh={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows a single pending update, with its version and its button", () => {
    render(
      <UpdateAllBanner
        plugins={[plugin("a", "2.0.0"), plugin("b")]}
        lang="en"
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByText("1 update available")).toBeTruthy();
    expect(screen.getByText("a, version 2.0.0")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update" })).toBeTruthy();
  });

  it("counts and names the pending packages", () => {
    render(
      <UpdateAllBanner
        plugins={[plugin("zigbee2mqtt", "2.0.0"), plugin("netatmo", "1.4.0"), plugin("mcz")]}
        lang="en"
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByText("2 updates available")).toBeTruthy();
    expect(screen.getByText("zigbee2mqtt, netatmo")).toBeTruthy();
  });

  it("counts personal sources like the navigation badge does, and names them apart", () => {
    render(
      <UpdateAllBanner
        plugins={[plugin("a", "2.0.0"), plugin("mine", "0.3.0", "personal")]}
        lang="en"
        onRefresh={() => {}}
      />,
    );
    // The badge counts every pending update; the banner must agree with it.
    expect(screen.getByText("2 updates available")).toBeTruthy();
    expect(screen.getByText("1 has a question for you: update it from its own page.")).toBeTruthy();
    // The button no longer claims to update everything, because it cannot.
    expect(screen.getByRole("button", { name: "Update the others" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Update all" })).toBeNull();
  });

  it("drops the button when every pending update needs its own confirmation", () => {
    render(
      <UpdateAllBanner
        plugins={[plugin("mine", "0.3.0", "personal"), plugin("lab", "1.2.0", "personal")]}
        lang="en"
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByText("2 updates available")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("updates every pending package, then refreshes", async () => {
    vi.useFakeTimers();
    const onRefresh = vi.fn();
    render(
      <UpdateAllBanner
        plugins={[plugin("a", "2.0.0"), plugin("b", "3.0.0"), plugin("mine", "0.3.0", "personal")]}
        lang="en"
        onRefresh={onRefresh}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Update the others" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });

    expect(api.updatePlugin).toHaveBeenCalledTimes(2);
    expect(api.updatePlugin).toHaveBeenCalledWith("a");
    expect(api.updatePlugin).toHaveBeenCalledWith("b");
    expect(api.updatePlugin).not.toHaveBeenCalledWith("mine");
    expect(onRefresh).toHaveBeenCalled();
  });

  it("says how many packages could not be updated", async () => {
    vi.useFakeTimers();
    vi.mocked(api.updatePlugin).mockRejectedValue(new Error("checksum mismatch"));
    render(
      <UpdateAllBanner
        plugins={[plugin("a", "2.0.0"), plugin("b", "3.0.0")]}
        lang="en"
        onRefresh={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Update all" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });

    // A stale registry SHA256 fails every package; the banner used to re-render
    // identically and tell the user nothing.
    expect(screen.getByText("2 packages could not be updated.")).toBeTruthy();
  });

  it("keeps going when one package fails", async () => {
    vi.useFakeTimers();
    vi.mocked(api.updatePlugin)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ success: true });
    const onRefresh = vi.fn();

    render(
      <UpdateAllBanner
        plugins={[plugin("a", "2.0.0"), plugin("b", "3.0.0")]}
        lang="en"
        onRefresh={onRefresh}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Update all" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });

    expect(api.updatePlugin).toHaveBeenCalledWith("b");
    expect(onRefresh).toHaveBeenCalled();
  });

  it("counts the services, updates those that ask nothing, and names all of them", async () => {
    vi.useFakeTimers();
    const update = vi.fn().mockResolvedValue(true);
    render(
      <UpdateAllBanner
        plugins={[plugin("a", "2.0.0")]}
        services={[
          { id: "s1", name: "Broker", version: "2", asks: false, update },
          { id: "s2", name: "Bridge", version: "3", asks: true, update: null },
        ]}
        lang="en"
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByText("3 updates available")).toBeTruthy();
    expect(screen.getByText("a, Broker, Bridge")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Update the others" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(api.updatePlugin).toHaveBeenCalledWith("a");
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("does not speak of a question when Docker cannot be used", () => {
    render(
      <UpdateAllBanner
        plugins={[]}
        services={[{ id: "s1", name: "Broker", version: "2", asks: false, update: null }]}
        lang="en"
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByText("Broker, version 2")).toBeTruthy();
    expect(screen.queryByText(/question/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("stays busy until the page has read the new version", async () => {
    vi.useFakeTimers();
    vi.mocked(api.updatePlugin).mockResolvedValue({ success: true } as never);
    let read: () => void = () => {};
    render(
      <UpdateAllBanner
        plugins={[plugin("a", "2.0.0")]}
        lang="en"
        onRefresh={() => new Promise<void>((done) => (read = done))}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(1600)));
    expect(useUpdates.getState().items.a).toBe("busy");
    expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => read());
    expect(useUpdates.getState().items.a).toBeFalsy();
  });
});
