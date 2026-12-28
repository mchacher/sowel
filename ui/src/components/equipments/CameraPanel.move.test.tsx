import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "../../test-utils";
import type { DataBindingWithValue, OrderBindingWithDetails } from "../../types";

// Spec 261 — arrows, zoom and saved positions on a camera's picture.

vi.mock("../../api", () => ({
  getAccessToken: () => "tok-123",
  getCameraStreamUrl: (id: string) => `/api/v1/equipments/${id}/camera/stream.m3u8`,
}));

const snapshot = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("../../hooks/useCameraSnapshot", () => ({
  useCameraSnapshot: () => ({
    url: "blob:picture",
    takenAt: null,
    last: null,
    error: false,
    refresh: snapshot.refresh,
  }),
}));

import { BottomSheet } from "../dashboard/BottomSheet";
import { CameraPanel } from "./CameraPanel";

const snapshotBinding = {
  alias: "snapshot",
  category: "camera_snapshot_url",
  value: "[private]",
} as unknown as DataBindingWithValue;

function data(category: string, value: unknown, alias = category): DataBindingWithValue {
  return { alias, category, value } as unknown as DataBindingWithValue;
}

function order(category: string, alias: string, enumValues?: string[]): OrderBindingWithDetails {
  return { alias, category, type: "enum", enumValues } as unknown as OrderBindingWithDetails;
}

const presets = data("camera_presets", [
  { id: "1", name: "Portail" },
  { id: "2", name: "" },
]);

function renderPanel(
  dataBindings: DataBindingWithValue[],
  orderBindings: OrderBindingWithDetails[],
  onExecuteOrder: (alias: string, value: unknown) => Promise<void> = async () => {},
) {
  return render(
    <CameraPanel
      dataBindings={[snapshotBinding, ...dataBindings]}
      orderBindings={orderBindings}
      equipmentId="eq-1"
      onExecuteOrder={onExecuteOrder}
    />,
  );
}

describe("CameraPanel — arrows (spec 261)", () => {
  beforeEach(() => {
    snapshot.refresh.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows no arrow and no positions without the bindings, but the digital zoom", () => {
    renderPanel([], []);
    expect(screen.queryByRole("button", { name: "Move the camera left" })).toBeNull();
    expect(screen.queryByText("Saved positions")).toBeNull();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeTruthy();
  });

  it("draws the arrows the camera accepts", () => {
    renderPanel([], [order("move_camera", "ptz", ["left", "right"])]);
    expect(screen.getByRole("button", { name: "Move the camera left" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Move the camera right" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Move the camera up" })).toBeNull();
  });

  it("sends one step per press and disables the controls until it ends", async () => {
    let finish: () => void = () => {};
    const exec = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    renderPanel([presets], [order("move_camera", "ptz"), order("go_to_camera_preset", "go")], exec);
    const left = screen.getByRole("button", { name: "Move the camera left" });
    fireEvent.click(left);
    fireEvent.click(left);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec).toHaveBeenCalledWith("ptz", "left");
    expect((left as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Portail" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    await act(async () => finish());
    expect((left as HTMLButtonElement).disabled).toBe(false);
  });

  it("reads a fresh picture one second after a step, not before", async () => {
    vi.useFakeTimers();
    renderPanel([], [order("move_camera", "ptz")]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Move the camera up" }));
    });
    act(() => vi.advanceTimersByTime(900));
    expect(snapshot.refresh).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(200));
    expect(snapshot.refresh).toHaveBeenCalledTimes(1);
  });

  it("says why a step failed and gives the controls back", async () => {
    const exec = vi.fn(async () => {
      throw new Error("The camera did not answer");
    });
    renderPanel([], [order("move_camera", "ptz")], exec);
    const right = screen.getByRole("button", { name: "Move the camera right" });
    await act(async () => {
      fireEvent.click(right);
    });
    // A plain error is worded by apiErrorText, as a failed monitoring switch is.
    expect(screen.getByRole("status").textContent).toBe("An error occurred");
    expect((right as HTMLButtonElement).disabled).toBe(false);
  });

  it("hides arrows, zoom and positions when monitoring is off", () => {
    renderPanel(
      [data("camera_monitoring", false), presets],
      [order("move_camera", "ptz"), order("go_to_camera_preset", "go")],
    );
    expect(screen.queryByRole("button", { name: "Move the camera left" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Zoom in" })).toBeNull();
    expect(screen.queryByText("Saved positions")).toBeNull();
  });
});

describe("CameraPanel — zoom (spec 261)", () => {
  it("asks the camera to zoom when it can", async () => {
    const exec = vi.fn(async () => {});
    renderPanel([], [order("move_camera", "ptz", ["left", "right", "zoom_in", "zoom_out"])], exec);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    });
    expect(exec).toHaveBeenCalledWith("ptz", "zoom_in");
    expect(screen.queryByTestId("camera-zoom-level")).toBeNull();
  });

  it("zooms the picture in the browser otherwise, sending nothing", () => {
    const exec = vi.fn(async () => {});
    renderPanel([], [order("move_camera", "ptz", ["left", "right"])], exec);
    const zoomIn = screen.getByRole("button", { name: "Zoom in" }) as HTMLButtonElement;
    const zoomOut = screen.getByRole("button", { name: "Zoom out" }) as HTMLButtonElement;
    expect(zoomOut.disabled).toBe(true);
    fireEvent.click(zoomIn);
    expect(screen.getByTestId("camera-zoom-level").textContent).toBe("×2");
    fireEvent.click(zoomIn);
    expect(screen.getByTestId("camera-zoom-level").textContent).toBe("×4");
    expect(zoomIn.disabled).toBe(true);
    fireEvent.click(zoomOut);
    expect(screen.getByTestId("camera-zoom-level").textContent).toBe("×2");
    expect(exec).not.toHaveBeenCalled();
    const img = document.querySelector("img") as HTMLImageElement;
    expect(img.style.transform).toContain("scale(2)");
  });

  it("goes back to x1 when the camera is turned off", () => {
    const orders = [order("move_camera", "ptz", ["left", "right"])];
    const panel = (on: boolean) => (
      <CameraPanel
        dataBindings={[snapshotBinding, data("camera_monitoring", on)]}
        orderBindings={orders}
        equipmentId="eq-1"
        onExecuteOrder={async () => {}}
      />
    );
    const view = render(panel(true));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByTestId("camera-zoom-level").textContent).toBe("×2");
    view.rerender(panel(false));
    view.rerender(panel(true));
    expect(screen.queryByTestId("camera-zoom-level")).toBeNull();
    expect((document.querySelector("img") as HTMLImageElement).style.transform).toBe("");
  });
});

describe("CameraPanel — a zoomed picture in the phone's sheet (spec 261)", () => {
  /** A finger going 200 px down on the picture; says whether the sheet closed. */
  function dragDown(zoomed: boolean): boolean {
    const onClose = vi.fn();
    render(
      <BottomSheet open onClose={onClose} title="Garden">
        <CameraPanel
          bare
          dataBindings={[snapshotBinding]}
          orderBindings={[]}
          equipmentId="eq-1"
          onExecuteOrder={async () => {}}
        />
      </BottomSheet>,
    );
    if (zoomed) fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    const picture = document.querySelector("img") as HTMLImageElement;
    fireEvent.touchStart(picture, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(picture, { touches: [{ clientY: 300 }] });
    fireEvent.touchEnd(picture);
    return onClose.mock.calls.length > 0;
  }

  it("does not close it when dragged down", () => {
    expect(dragDown(true)).toBe(false);
  });

  it("still closes it at x1, as any part of the sheet does", () => {
    expect(dragDown(false)).toBe(true);
  });
});

describe("CameraPanel — saved positions (spec 261)", () => {
  beforeEach(() => {
    snapshot.refresh.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const orders = [
    order("go_to_camera_preset", "go"),
    order("save_camera_preset", "save"),
    order("delete_camera_preset", "forget"),
  ];

  it("lists the positions and goes to one, then reads the picture after 3 s", async () => {
    vi.useFakeTimers();
    const exec = vi.fn(async () => {});
    renderPanel([presets], orders, exec);
    expect(screen.getByRole("button", { name: "Saved position 2" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Portail" }));
    });
    expect(exec).toHaveBeenCalledWith("go", "1");
    act(() => vi.advanceTimersByTime(2_900));
    expect(snapshot.refresh).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(200));
    expect(snapshot.refresh).toHaveBeenCalledTimes(1);
  });

  it("saves the current view under a name, never a blank one", async () => {
    const exec = vi.fn(async () => {});
    renderPanel([presets], orders, exec);
    fireEvent.click(screen.getByRole("button", { name: "Save this view" }));
    const field = screen.getByRole("textbox", { name: "Name of the position" });
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    fireEvent.change(field, { target: { value: "   " } });
    expect(save.disabled).toBe(true);
    fireEvent.change(field, { target: { value: " Allée " } });
    await act(async () => {
      fireEvent.click(save);
    });
    expect(exec).toHaveBeenCalledWith("save", "Allée");
  });

  it("deletes a position only once confirmed", async () => {
    const exec = vi.fn(async () => {});
    const confirm = vi
      .spyOn(window, "confirm")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    renderPanel([presets], orders, exec);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const forget = screen.getByRole("button", { name: "Delete the position Portail" });
    fireEvent.click(forget);
    expect(exec).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(forget);
    });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(exec).toHaveBeenCalledWith("forget", "1");
  });

  it("gives each control of the row a finger's height on a phone", () => {
    renderPanel([presets], orders);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save this view" }));
    for (const [role, name] of [
      ["button", "Done"],
      ["button", "Portail"],
      ["textbox", "Name of the position"],
      ["button", "Cancel"],
      ["button", "Save"],
    ] as const) {
      expect(screen.getByRole(role, { name }).className, name).toContain("min-h-11");
    }
  });

  it("says when no position is saved, and still offers to save one", () => {
    renderPanel([data("camera_presets", [])], orders);
    expect(screen.getByText("No saved position yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save this view" })).toBeTruthy();
  });
});

describe("CameraPanel — the camera's own detection (spec 261)", () => {
  it("sends the value asked and shows it while the order runs", async () => {
    let finish: () => void = () => {};
    const exec = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    renderPanel(
      [data("camera_detection_enabled", false)],
      [order("set_camera_detection_enabled", "detect")],
      exec,
    );
    const detects = screen.getByRole("switch", { name: "Detection by the camera" });
    expect(detects.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(detects);
    expect(exec).toHaveBeenCalledWith("detect", true);
    expect(detects.getAttribute("aria-checked")).toBe("true");
    await act(async () => finish());
  });

  it("goes back and says why when the order fails", async () => {
    const exec = vi.fn(async () => {
      throw new Error("refused");
    });
    renderPanel(
      [data("camera_detection_enabled", false)],
      [order("set_camera_detection_enabled", "detect")],
      exec,
    );
    const detects = screen.getByRole("switch", { name: "Detection by the camera" });
    await act(async () => {
      fireEvent.click(detects);
    });
    expect(detects.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("status").textContent).toBe("An error occurred");
  });

  it("keeps the value asked after a success, until the camera reports it", async () => {
    const exec = vi.fn(async () => {});
    const view = renderPanel(
      [data("camera_detection_enabled", false)],
      [order("set_camera_detection_enabled", "detect")],
      exec,
    );
    const detects = screen.getByRole("switch", { name: "Detection by the camera" });
    await act(async () => {
      fireEvent.click(detects);
    });
    expect(detects.getAttribute("aria-checked")).toBe("true");
    view.rerender(
      <CameraPanel
        dataBindings={[snapshotBinding, data("camera_detection_enabled", true)]}
        orderBindings={[order("set_camera_detection_enabled", "detect")]}
        equipmentId="eq-1"
        onExecuteOrder={exec}
      />,
    );
    expect(detects.getAttribute("aria-checked")).toBe("true");
  });

  it("says that it is unknown when the camera does not report it, as monitoring does", () => {
    renderPanel([], [order("set_camera_detection_enabled", "detect")]);
    expect(screen.getByRole("switch", { name: "Detection by the camera: unknown" })).toBeTruthy();
    expect(screen.getByText("Detection by the camera: unknown")).toBeTruthy();
  });

  it("keeps the picture when it is off", () => {
    renderPanel(
      [data("camera_detection_enabled", false), data("camera_monitoring", true)],
      [order("set_camera_detection_enabled", "detect")],
    );
    expect(document.querySelector("img")).not.toBeNull();
  });
});
