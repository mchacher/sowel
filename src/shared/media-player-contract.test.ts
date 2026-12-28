import { describe, expect, it } from "vitest";
import {
  MEDIA_KEYS,
  MEDIA_PLAYER_CATEGORY_ALIASES,
  MEDIA_PLAYER_DATA_CATEGORIES,
  isMediaPlayerDevice,
  mediaPlayerAlias,
  mediaPlayerHasPanel,
  mediaPlayerOnBinding,
} from "./media-player-contract.js";

const orders = (...categories: string[]) => categories.map((category) => ({ category }));

describe("media player contract (spec 256)", () => {
  it.each([
    [["toggle_power", "set_input", "set_volume", "toggle_mute", "media_key"], true],
    [["toggle_power", "set_volume"], true],
    [["toggle_power"], false],
    [[], false],
  ])("orders %j: a panel is %s", (categories, panel) => {
    expect(mediaPlayerHasPanel(orders(...categories))).toBe(panel);
  });

  it("lists each key once, and no data takes the alias of the keys", () => {
    expect(new Set(MEDIA_KEYS).size).toBe(MEDIA_KEYS.length);
    const dataAliases = MEDIA_PLAYER_DATA_CATEGORIES.map((c) => MEDIA_PLAYER_CATEGORY_ALIASES[c]);
    expect(dataAliases).not.toContain("key");
  });

  it("names on/off `state`, reading and order, and keeps `power` for the watts", () => {
    expect(mediaPlayerAlias("on_off_state")).toBe("state");
    expect(mediaPlayerAlias("power")).toBe("power");
    expect(mediaPlayerAlias("toggle_power")).toBe("state");
    expect(mediaPlayerAlias("generic")).toBeUndefined();
  });

  it("reads on/off by category, whatever its alias, never from watts or `playing`", () => {
    const on = { alias: "power", category: "on_off_state", value: true };
    const playing = { alias: "state", category: "generic", value: "playing" };
    const watts = { alias: "power", category: "power", value: 80 };
    expect(mediaPlayerOnBinding([watts, playing, on])).toBe(on);
    expect(mediaPlayerOnBinding([watts, playing])).toBeUndefined();
  });

  it("reads the player's on/off, not the relay of the plug bound before it", () => {
    const relay = { alias: "state", category: "on_off_state", deviceId: "plug", value: "ON" };
    const own = { alias: "power", category: "on_off_state", deviceId: "tv", value: false };
    const volume = { alias: "volume", category: "media_volume", deviceId: "tv", value: 5 };
    expect(mediaPlayerOnBinding([relay, own, volume])).toBe(own);
    expect(mediaPlayerOnBinding([relay, own])).toBe(relay);
  });

  it("tells a media player from a plug", () => {
    const relay = { category: "on_off_state", type: "boolean" };
    const watts = { category: "power", type: "number" };
    expect(isMediaPlayerDevice([{ category: "media_volume" }], [])).toBe(true);
    expect(isMediaPlayerDevice([relay, watts], orders("toggle_power"))).toBe(false);
  });
});
