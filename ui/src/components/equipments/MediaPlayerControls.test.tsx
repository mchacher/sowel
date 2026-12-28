import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { act, fireEvent, render, screen, userEvent, waitFor } from "../../test-utils";
import { ApiError } from "../../api/client";
import { MEDIA_KEYS } from "../../lib/media-player-contract";
import type { EquipmentWithDetails } from "../../types";
import { EquipmentDetailSheet } from "../dashboard/WidgetDetailSheet";
import { MediaPlayerControls } from "./MediaPlayerControls";

// Spec 256 — the remote control of a media player.

const on = { alias: "state", category: "on_off_state", type: "boolean", value: true };
const data = (category: string, value: unknown) => ({
  alias: category,
  category,
  type: typeof value === "string" ? "text" : typeof value,
  value,
});
const order = (alias: string, category: string, over: object = {}) => ({
  alias,
  category,
  ...over,
});
const power = order("state", "toggle_power");
const keys = (...enumValues: string[]) => order("key", "media_key", { enumValues });
const source = (...enumValues: string[]) => order("input_source", "set_input", { enumValues });

function tv(
  dataBindings: object[],
  orderBindings: object[],
  over: object = {},
): EquipmentWithDetails {
  return {
    id: "tv",
    name: "TV",
    zoneId: "z",
    type: "media_player",
    enabled: true,
    status: "online",
    dataBindings,
    orderBindings,
    ...over,
  } as unknown as EquipmentWithDetails;
}

function show(dataBindings: object[], orderBindings: object[], send = vi.fn(async () => {})) {
  const view = render(
    <MediaPlayerControls equipment={tv(dataBindings, orderBindings)} onExecuteOrder={send} />,
  );
  const update = (next: object[]) =>
    view.rerender(
      <MediaPlayerControls equipment={tv(next, orderBindings)} onExecuteOrder={send} />,
    );
  return { ...view, send, update };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const noButton = (name: string | RegExp) =>
  expect(screen.queryByRole("button", { name })).toBeNull();
const select = () => screen.getByRole("combobox", { name: "Source" }) as HTMLSelectElement;

describe("MediaPlayerControls: what is shown", () => {
  it("shows every row for a player that has everything", async () => {
    show(
      [
        on,
        data("media_input", "TV"),
        data("media_volume", 18),
        data("media_mute", false),
        data("media_channel", "5 Channel 5"),
      ],
      [
        power,
        source("TV", "Netflix"),
        order("volume", "set_volume"),
        order("mute", "toggle_mute"),
        keys(...MEDIA_KEYS),
      ],
    );
    expect(screen.getByText("TV – 5 Channel 5")).toBeTruthy();
    for (const name of ["Turn off", "Volume up", "Mute", "Next channel", "Up", "OK", "Home"]) {
      expect(button(name)).toBeTruthy();
    }
    for (const name of ["Rewind", "Play", "Pause", "Fast forward"])
      expect(button(name)).toBeTruthy();
    noButton("7");
    await userEvent.click(button("Digits"));
    expect(button("7")).toBeTruthy();
    noButton("Up");
  });

  it("shows the volume alone when it is all there is", () => {
    show([data("media_volume", 18)], [order("volume", "set_volume")]);
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(button("Volume up").disabled).toBe(false);
  });

  it.each([
    ["arrows", keys("up", "ok"), "Up"],
    ["digits", keys("digit_1", "digit_2"), "1"],
  ])("only the %s: no switch", (_name, key, name) => {
    show([on], [key]);
    expect(button(name)).toBeTruthy();
    noButton("Arrows");
    noButton("Digits");
  });

  it("never shows a key outside the list", () => {
    show([on], [keys("ok", "self_destruct")]);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["OK"]);
  });

  it("a TV bound before the spec keeps its power, five sources and mute", async () => {
    const { send } = show(
      [
        { alias: "power", category: "on_off_state", type: "boolean", value: true },
        data("media_input", "HDMI1"),
        data("media_mute", true),
      ],
      [order("state", "toggle_power"), source(), order("mute", "toggle_mute")],
    );
    expect([...select().options].map((o) => o.value)).toEqual([
      "TV",
      "HDMI1",
      "HDMI2",
      "HDMI3",
      "HDMI4",
    ]);
    await userEvent.click(button("Turn off"));
    await userEvent.click(button("Unmute"));
    expect(send.mock.calls).toEqual([
      ["state", false],
      ["mute", false],
    ]);
  });

  it("off: power and source act, the rest is disabled", async () => {
    const { send } = show(
      [{ ...on, value: false }, data("media_input", "Netflix"), data("media_volume", 18)],
      [
        power,
        source("TV", "Netflix"),
        order("volume", "set_volume"),
        order("mute", "toggle_mute"),
        keys("up", "channel_up", "play"),
      ],
    );
    expect(screen.getByText("Off")).toBeTruthy();
    for (const name of ["Volume up", "Volume down", "Mute", "Up", "Next channel", "Play"]) {
      expect(button(name).disabled, name).toBe(true);
    }
    // The last source too can be chosen: nothing is selected while off.
    expect(select().value).toBe("");
    await userEvent.selectOptions(select(), "Netflix");
    await userEvent.click(button("Turn on"));
    expect(send.mock.calls).toEqual([
      ["input_source", "Netflix"],
      ["state", true],
    ]);
  });

  it.each([
    ["not reported yet", [{ ...on, value: null }]],
    ["never reported", []],
  ])("on/off %s: the controls act, with the source and the channel", (_name, state) => {
    show(
      [...state, data("media_input", "TV"), data("media_channel", "5 Channel 5")],
      [power, keys("ok")],
    );
    expect(screen.getByText("TV – 5 Channel 5")).toBeTruthy();
    expect(screen.queryByText("Off")).toBeNull();
    expect(button("OK").disabled).toBe(false);
  });

  it("follows the TV, not the metering plug beside it", async () => {
    const { send } = show(
      [
        { ...on, alias: "state_2", deviceId: "plug", value: true },
        { ...on, deviceId: "tv", value: false },
        { ...data("media_input", "TV"), deviceId: "tv" },
        { ...data("power", 80), deviceId: "plug" },
      ],
      [power, order("state_2", "toggle_power")],
    );
    expect(screen.getByText("Off")).toBeTruthy();
    await userEvent.click(button("Turn on"));
    expect(send.mock.calls).toEqual([["state", true]]);
  });
});

describe("MediaPlayerControls: source", () => {
  it("shows a current source missing from the list, not to be chosen", () => {
    show([on, data("media_input", "AirPlay")], [source("TV", "Netflix")]);
    expect(select().value).toBe("AirPlay");
    expect([...select().options].map((o) => [o.value, o.disabled])).toEqual([
      ["AirPlay", true],
      ["TV", false],
      ["Netflix", false],
    ]);
  });

  it("keeps the source chosen until the player reports another", async () => {
    const { update } = show([on, data("media_input", "TV")], [source("TV", "HDMI 1", "Netflix")]);
    await userEvent.selectOptions(select(), "Netflix");
    expect(select().value).toBe("Netflix");
    update([on, data("media_input", "TV")]);
    expect(select().value).toBe("Netflix");
    update([on, data("media_input", "HDMI 1")]);
    expect(select().value).toBe("HDMI 1");
  });

  it("shows the reported source again after 30 s without news", async () => {
    vi.useFakeTimers();
    try {
      show([on, data("media_input", "TV")], [source("TV", "Netflix")]);
      fireEvent.change(select(), { target: { value: "Netflix" } });
      await act(() => vi.advanceTimersByTimeAsync(29_000));
      expect(select().value).toBe("Netflix");
      await act(() => vi.advanceTimersByTimeAsync(2_000));
      expect(select().value).toBe("TV");
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes back to the reported source on a failure, and says why", async () => {
    const send = vi.fn().mockRejectedValue(new ApiError(503, "Integration tv not connected"));
    show([on, data("media_input", "TV")], [source("TV", "Netflix")], send);
    await userEvent.selectOptions(select(), "Netflix");
    expect(await screen.findByText("Integration tv not connected")).toBeTruthy();
    expect(select().value).toBe("TV");
  });
});

describe("MediaPlayerControls: volume", () => {
  it("sends one order after five taps", async () => {
    const { send } = show([on, data("media_volume", 18)], [order("volume", "set_volume")]);
    for (let i = 0; i < 5; i++) fireEvent.click(button("Volume up"));
    expect(screen.getByText("23")).toBeTruthy();
    await waitFor(() => expect(send).toHaveBeenCalled(), { timeout: 2_000 });
    expect(send.mock.calls).toEqual([["volume", 23]]);
  });

  it("sends one key per tap without set_volume", async () => {
    const { send } = show([on, data("media_volume", 18)], [keys("volume_up", "volume_down")]);
    expect(screen.getByText("18")).toBeTruthy();
    for (let i = 0; i < 5; i++) fireEvent.click(button("Volume up"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(5));
    expect(send.mock.calls).toEqual(Array(5).fill(["key", "volume_up"]));
  });

  it("uses the keys while no level is reported", () => {
    show([on], [order("volume", "set_volume"), keys("volume_up", "volume_down")]);
    expect(button("Volume up").disabled).toBe(false);
  });

  it("goes by half percents without rounding them", () => {
    const half = order("volume", "set_volume", { step: 0.5, unit: "%" });
    show([on, data("media_volume", 18)], [half]);
    fireEvent.click(button("Volume up"));
    expect(screen.getByText("18.5%")).toBeTruthy();
  });

  it("still sends the last level when the panel closes at once", async () => {
    const { send, unmount } = show([on, data("media_volume", 18)], [order("volume", "set_volume")]);
    fireEvent.click(button("Volume up"));
    unmount();
    await waitFor(() => expect(send.mock.calls).toEqual([["volume", 19]]));
  });

  it.each([
    ["ends the mute once the level is set", vi.fn(async () => {}), ["volume", "mute"]],
    ["keeps the mute when the level fails", vi.fn().mockRejectedValue(new Error()), ["volume"]],
  ])("a new level while muted %s", async (_name, send, sent) => {
    show(
      [on, data("media_volume", 18), data("media_mute", true)],
      [order("volume", "set_volume"), order("mute", "toggle_mute")],
      send,
    );
    fireEvent.click(button("Volume up"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(sent.length));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    const expected = [
      ["volume", 19],
      ["mute", false],
    ];
    expect(send.mock.calls).toEqual(expected.slice(0, sent.length));
  });

  it("keeps a mute pressed right after a tap on +", async () => {
    const sound = (muted: boolean) => [on, data("media_volume", 18), data("media_mute", muted)];
    const { send, update } = show(sound(false), [
      order("volume", "set_volume"),
      order("mute", "toggle_mute"),
    ]);
    fireEvent.click(button("Volume up"));
    fireEvent.click(button("Mute"));
    update(sound(true)); // reported before the level leaves
    await waitFor(() => expect(send).toHaveBeenCalledWith("volume", 19), { timeout: 2_000 });
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(send.mock.calls).toEqual([
      ["mute", true],
      ["volume", 19],
    ]);
  });

  it("keeps the new level when only the unmute fails, and says why", async () => {
    const send = vi.fn(async (alias: string) => {
      if (alias === "mute") throw new ApiError(503, "The TV refused");
    });
    show(
      [on, data("media_volume", 18), data("media_mute", true)],
      [order("volume", "set_volume"), order("mute", "toggle_mute")],
      send as never,
    );
    fireEvent.click(button("Volume up"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("The TV refused"), {
      timeout: 2_000,
    });
    expect(screen.getByText("19")).toBeTruthy();
  });

  it("does not round a fine step without a unit", () => {
    show([on, data("media_volume", 18)], [order("volume", "set_volume", { step: 0.25 })]);
    fireEvent.click(button("Volume up"));
    expect(screen.getByText("18.25")).toBeTruthy();
  });

  it("goes by half decibels up to the maximum, with the unit", () => {
    const db = order("volume", "set_volume", { min: -80, max: -30, step: 0.5, unit: "dB" });
    show([on, data("media_volume", -31)], [db]);
    fireEvent.click(button("Volume up"));
    expect(screen.getByText(/^-30\.5\sdB$/)).toBeTruthy();
    fireEvent.click(button("Volume up"));
    expect(screen.getByText(/^-30\sdB$/)).toBeTruthy();
    expect(button("Volume up").disabled).toBe(true);
  });
});

describe("MediaPlayerControls: keys", () => {
  it("sends the keys one after the other, in the order pressed", async () => {
    const done: (() => void)[] = [];
    const send = vi.fn(() => new Promise<void>((resolve) => done.push(resolve)));
    show([on], [keys("digit_1", "digit_2")], send);
    fireEvent.click(button("1"));
    fireEvent.click(button("2"));
    expect(send.mock.calls).toEqual([["key", "digit_1"]]);
    done[0]();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith("key", "digit_2");
  });

  it("still sends the keys already pressed when the panel closes", async () => {
    const { send, unmount } = show([on], [keys("digit_1", "digit_2")]);
    fireEvent.click(button("1"));
    fireEvent.click(button("2"));
    unmount();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith("key", "digit_2");
  });

  it("drops the keys that waited too long behind a slow one, then starts again", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    let answer = () => {};
    const send = vi
      .fn()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (answer = resolve)))
      .mockResolvedValue(undefined);
    show([on], [keys("digit_1", "digit_2", "digit_3")], send);
    fireEvent.click(button("1"));
    fireEvent.click(button("2"));
    now.mockReturnValue(1_045_000);
    await act(async () => answer());
    expect(send.mock.calls).toEqual([["key", "digit_1"]]);
    fireEvent.click(button("3"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith("key", "digit_3");
    now.mockRestore();
  });

  it("drops the keys waiting behind a failure, then starts again", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("no")).mockResolvedValue(undefined);
    show([on], [keys("digit_1", "digit_2", "digit_3")], send);
    fireEvent.click(button("1"));
    fireEvent.click(button("2"));
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(button("3"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith("key", "digit_3");
  });
});

describe("the panel of the tile", () => {
  const sheet = (over: object) => {
    const send = vi.fn().mockResolvedValue(undefined);
    render(
      <MemoryRouter>
        <EquipmentDetailSheet
          widget={{ id: "w", type: "equipment", equipmentId: "tv" } as never}
          equipment={tv([on, data("media_input", "TV")], [power, keys("ok")], over)}
          onExecuteOrder={send}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    return send;
  };
  // The controls are fetched when the panel opens.
  const loaded = () => screen.findByRole("button", { name: "OK" });

  it("holds the controls and the way to the page", async () => {
    const send = sheet({});
    await userEvent.click(await loaded());
    expect(send.mock.calls).toEqual([["tv", "key", "ok"]]);
    expect(screen.getByRole("link", { name: /Open the page/ })).toBeTruthy();
  });

  it("lights a hand-picked icon with the player", () => {
    const header = (value: boolean) => {
      const { container, unmount } = render(
        <MemoryRouter>
          <EquipmentDetailSheet
            widget={{ id: "w", type: "equipment", equipmentId: "tv", icon: "plug" } as never}
            equipment={tv([{ ...on, value }], [])}
            onExecuteOrder={vi.fn()}
            onClose={vi.fn()}
          />
        </MemoryRouter>,
      );
      const drawn = container.ownerDocument.querySelector('[class*="scale-[0.35]"]')?.innerHTML;
      unmount();
      return drawn;
    };
    expect(header(true)).toBeTruthy();
    expect(header(true)).not.toBe(header(false));
  });

  it("disabled: no control", async () => {
    sheet({ enabled: false });
    expect(await screen.findByText("Disabled")).toBeTruthy();
    noButton("OK");
    noButton("Turn off");
  });

  it("annex: gives the reason of a failure once", async () => {
    const send = sheet({ annexId: "annex" });
    send.mockRejectedValue(new ApiError(503, "The box is away"));
    await userEvent.click(await loaded());
    await waitFor(() => expect(screen.getAllByRole("status")).toHaveLength(1));
  });

  it("offline: says so, without the last source", async () => {
    sheet({ status: "offline" });
    await loaded();
    expect(screen.getByText("Disconnected")).toBeTruthy();
    expect(screen.queryByText("TV – ")).toBeNull();
    expect(screen.getAllByText("TV")).toHaveLength(1); // the title
  });

  it("offline: the last source, level and mute are not shown as current", () => {
    render(
      <MediaPlayerControls
        equipment={tv(
          [on, data("media_input", "Netflix"), data("media_volume", 18), data("media_mute", true)],
          [
            source("TV", "Netflix"),
            order("volume", "set_volume"),
            order("mute", "toggle_mute"),
            keys("ok"),
          ],
          { status: "offline" },
        )}
        onExecuteOrder={vi.fn()}
      />,
    );
    expect(select().value).toBe("");
    expect(screen.queryByText("18")).toBeNull();
    expect(button("Mute")).toBeTruthy();
    expect(button("OK").disabled).toBe(false);
  });
});
