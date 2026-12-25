import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, userEvent, waitFor } from "../../test-utils";
import type { DataBindingWithValue, OrderBindingWithDetails } from "../../types";

// #1187 — hls.js left the first load: it is imported when a live view starts
// (a static import is rejected by the lint rule, see lib/bundle-lint.test.ts).
// The live view must behave as before: auth header on every request, the
// error and retry affordance for a browser hls.js does not support.

const hls = vi.hoisted(() => ({
  supportChecks: 0,
  supported: true,
  instances: [] as {
    config: { xhrSetup?: (xhr: { setRequestHeader: (k: string, v: string) => void }) => void };
    source?: string;
    destroyed: boolean;
  }[],
}));

vi.mock("hls.js", () => {
  class FakeHls {
    static Events = { ERROR: "hlsError" };
    static isSupported() {
      hls.supportChecks += 1;
      return hls.supported;
    }
    rec: (typeof hls.instances)[number];
    constructor(config: (typeof hls.instances)[number]["config"]) {
      this.rec = { config, destroyed: false };
      hls.instances.push(this.rec);
    }
    on() {}
    loadSource(url: string) {
      this.rec.source = url;
    }
    attachMedia() {}
    destroy() {
      this.rec.destroyed = true;
    }
  }
  return { default: FakeHls };
});

vi.mock("../../api", () => ({
  getAccessToken: () => "tok-123",
  getCameraStreamUrl: (id: string) => `/api/v1/equipments/${id}/camera/stream.m3u8`,
}));

const snapshot = vi.hoisted(() => ({ error: false }));
vi.mock("../../hooks/useCameraSnapshot", () => ({
  useCameraSnapshot: () => ({
    url: null,
    takenAt: null,
    error: snapshot.error,
    refresh: () => {},
  }),
}));

import { CameraPanel } from "./CameraPanel";

const streamBinding = {
  alias: "stream",
  category: "camera_stream_url",
  value: "rtsp://cam",
} as unknown as DataBindingWithValue;

function renderPanel() {
  return render(
    <CameraPanel
      dataBindings={[streamBinding]}
      orderBindings={[]}
      equipmentId="eq-1"
      onExecuteOrder={async () => {}}
    />,
  );
}

describe("CameraPanel live view (hls.js on demand)", () => {
  beforeEach(() => {
    hls.supported = true;
    hls.supportChecks = 0;
    hls.instances.length = 0;
  });

  it("does not load hls.js until the live view starts, then streams with the auth header", async () => {
    renderPanel();
    await act(async () => {});
    expect(hls.supportChecks).toBe(0);

    await userEvent.click(screen.getByRole("button", { name: "Live view" }));

    await waitFor(() => expect(hls.instances).toHaveLength(1));
    expect(hls.supportChecks).toBe(1);
    const [instance] = hls.instances;
    expect(instance.source).toBe("/api/v1/equipments/eq-1/camera/stream.m3u8");
    const headers: Record<string, string> = {};
    instance.config.xhrSetup?.({ setRequestHeader: (k, v) => void (headers[k] = v) });
    expect(headers).toEqual({ Authorization: "Bearer tok-123" });

    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(instance.destroyed).toBe(true);
  });

  it("shows the error and retry affordance on a browser hls.js does not support", async () => {
    hls.supported = false;
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Live view" }));
    expect(await screen.findByText("Live view unavailable")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(hls.instances).toHaveLength(0);
  });

  it("stops the live view when monitoring goes off", async () => {
    const panel = (on: boolean) => (
      <CameraPanel
        dataBindings={[
          streamBinding,
          {
            alias: "m",
            category: "camera_monitoring",
            value: on,
          } as unknown as DataBindingWithValue,
        ]}
        orderBindings={[]}
        equipmentId="eq-1"
        onExecuteOrder={async () => {}}
      />
    );
    const { rerender } = render(panel(true));
    await userEvent.click(screen.getByRole("button", { name: "Live view" }));
    await waitFor(() => expect(hls.instances).toHaveLength(1));
    rerender(panel(false));
    expect(hls.instances[0].destroyed).toBe(true);
    expect(screen.getByText("Monitoring is off.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Live view" })).toBeNull();
  });

  it("creates no player when the live view stops before hls.js arrives", async () => {
    renderPanel();
    // Start and stop in the same tick: the import has not resolved yet.
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Live view" }));
    });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(hls.instances).toHaveLength(0);
    expect(screen.queryByText("Live view unavailable")).toBeNull();
  });
});

// Spec 248 — a camera whose monitoring is off serves no picture: the page says
// so instead of showing a fault.
describe("CameraPanel without a picture", () => {
  const binding = (category: string, value: unknown) =>
    ({ alias: category, category, value }) as unknown as DataBindingWithValue;
  const show = (monitoring: boolean) =>
    render(
      <CameraPanel
        dataBindings={[
          binding("camera_snapshot_url", "http://cam"),
          binding("camera_monitoring", monitoring),
          binding("camera_detection", "human"),
        ]}
        orderBindings={[]}
        equipmentId="eq-1"
        onExecuteOrder={async () => {}}
      />,
    );

  beforeEach(() => {
    snapshot.error = true;
  });

  it("explains it by the monitoring being off, with nothing to retry", () => {
    show(false);
    expect(screen.getByText("Monitoring is off.")).toBeTruthy();
    expect(screen.queryByText("Snapshot unavailable")).toBeNull();
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  });

  it("keeps the fault and its retry when monitoring is on", () => {
    show(true);
    expect(screen.getByText("Snapshot unavailable")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it.each([
    [undefined, true],
    ["annex-1", false],
  ])("says why an order failed, unless the page does (annex %s)", async (annexId, said) => {
    render(
      <CameraPanel
        dataBindings={[binding("camera_monitoring", true)]}
        orderBindings={
          [
            { alias: "monitoring", category: "set_camera_monitoring" },
          ] as unknown as OrderBindingWithDetails[]
        }
        equipmentId="eq-1"
        annexId={annexId}
        onExecuteOrder={async () => {
          throw new Error("boom");
        }}
      />,
    );
    await userEvent.click(screen.getByRole("switch", { name: "Monitoring" }));
    expect(screen.queryByRole("status") !== null).toBe(said);
  });

  it("names the last detection in the user's language", () => {
    show(true);
    expect(screen.getByText("person")).toBeTruthy();
  });
});
