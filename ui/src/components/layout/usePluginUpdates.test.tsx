// Spec 249: the counts of the menu follow without reloading the app.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, render, screen } from "../../test-utils";
import * as api from "../../api";
import type { PluginInfo } from "../../types";
import { usePluginUpdates, useUpdateWatch } from "./usePluginUpdates";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getPlugins: vi.fn(),
  getServiceInstances: vi.fn().mockResolvedValue([]),
}));

const integration = (latestVersion?: string) =>
  [{ manifest: { id: "a", type: "integration" }, latestVersion }] as unknown as PluginInfo[];

function Count({ admin }: { admin: boolean }) {
  useUpdateWatch(admin);
  return <p>{`${usePluginUpdates(admin).total} to update`}</p>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(api.getPlugins).mockReset().mockResolvedValue(integration());
});
afterEach(() => vi.useRealTimers());

it("reads the counts again every ten minutes", async () => {
  render(<Count admin />);
  await act(async () => {});
  expect(screen.getByText("0 to update")).toBeTruthy();
  vi.mocked(api.getPlugins).mockResolvedValue(integration("2.0.0"));
  await act(async () => void (await vi.advanceTimersByTimeAsync(10 * 60_000)));
  expect(screen.getByText("1 to update")).toBeTruthy();
});

it("reads nothing for a standard user", async () => {
  render(<Count admin={false} />);
  await act(async () => void (await vi.advanceTimersByTimeAsync(10 * 60_000)));
  expect(api.getPlugins).not.toHaveBeenCalled();
});
