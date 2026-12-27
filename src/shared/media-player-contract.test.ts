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
    expect(mediaPlayerAlias("on_off_state", "boolean")).toBe("state");
    expect(mediaPlayerAlias("power", "boolean")).toBe("state");
    expect(mediaPlayerAlias("power", "number")).toBe("power");
    expect(mediaPlayerAlias("toggle_power", "boolean")).toBe("state");
    expect(mediaPlayerAlias("generic", "text")).toBeUndefined();
  });

  it("reads on/off by category, then from an older boolean `power`, never from watts", () => {
    const on = { alias: "state", category: "on_off_state", type: "boolean", value: true };
    const playing = { alias: "state", category: "generic", type: "text", value: "playing" };
    const watts = { alias: "power", type: "number", value: 80 };
    const older = { alias: "power", type: "boolean", value: false };
    expect(mediaPlayerOnBinding([watts, on])).toBe(on);
    expect(mediaPlayerOnBinding([playing, older])).toBe(older);
    expect(mediaPlayerOnBinding([watts])).toBeUndefined();
    expect(mediaPlayerOnBinding([{ alias: "power", value: 0 }])).toBeUndefined();
  });

  it("tells a media player from a plug", () => {
    const relay = { category: "light_state", type: "boolean" };
    const watts = { category: "power", type: "number" };
    expect(isMediaPlayerDevice([{ category: "media_volume" }], [])).toBe(true);
    expect(isMediaPlayerDevice([relay, watts], orders("toggle_power"))).toBe(false);
  });
});
