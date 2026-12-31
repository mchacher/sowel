import { describe, it, expect, beforeEach } from "vitest";
import source from "../../public/splash.js?raw";
import html from "../../index.html?raw";
import { STARTUP_ANIMATION_KEY } from "./startup-animation";

// public/splash.js is a classic script served as-is (the CSP forbids an
// inline one), so it is not importable. Run its source against the real
// index.html markup in jsdom, with a stand-in storage, clock and window, and
// judge the splash by its computed style: a class that the cascade then
// overrides would hide nothing.

const KEY = "sowel_last_visit";
const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 8, 27, 8, 0, 0);

function makeStorage(initial: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(initial));
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => {
      m.delete(k);
    },
    setItem: (k, v) => {
      m.set(k, v);
    },
  };
}

const throwingStorage = new Proxy({} as Storage, {
  get() {
    throw new Error("SecurityError");
  },
});

interface RunOptions {
  clock?: { now: number };
  prefersDark?: boolean;
  /** The home-screen app, as the manifest's display mode reports it. */
  standalone?: boolean;
  /** iOS Safari's own flag for the home-screen app. */
  iosStandalone?: boolean;
  /** Navigation Timing type of this load; null when the API is missing. */
  navigation?: "navigate" | "reload" | "back_forward" | null;
  /** location.search of this load. */
  search?: string;
}

function run(
  storage: Storage,
  {
    clock = { now: NOW },
    prefersDark = false,
    standalone = false,
    iosStandalone = false,
    navigation = "navigate",
    search = "",
  }: RunOptions = {},
) {
  const fakeWindow = {
    addEventListener: () => {},
    matchMedia: (query: string) => ({
      matches: query.includes("display-mode") ? standalone : prefersDark,
    }),
    navigator: { standalone: iosStandalone },
    location: { search },
  };
  const fakePerformance = {
    getEntriesByType: () => {
      if (navigation === null) throw new Error("not supported");
      return [{ type: navigation }];
    },
  };
  new Function("document", "window", "localStorage", "Date", "performance", source)(
    document,
    fakeWindow,
    storage,
    {
      now: () => clock.now,
    },
    fakePerformance,
  );
  const splash = document.getElementById("splash")!;
  const style = getComputedStyle(splash);
  return {
    shown: style.display !== "none",
    background: style.backgroundColor,
    splashTs: document.documentElement.dataset.splashTs,
  };
}

describe("splash gate (#976)", () => {
  beforeEach(() => {
    document.documentElement.className = "";
    delete document.documentElement.dataset.splashTs;
    // innerHTML does not execute the <script> tags, only the markup lands.
    document.head.innerHTML = html.match(/<head>([\s\S]*)<\/head>/)![1];
    document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)![1];
  });

  it("shows the splash on a first visit and stamps its start", () => {
    const storage = makeStorage();
    expect(run(storage)).toMatchObject({ shown: true, splashTs: String(NOW) });
    expect(storage.getItem(KEY)).toBe(String(NOW));
  });

  it("hides the splash on a reload shortly after a visit", () => {
    const storage = makeStorage({ [KEY]: String(NOW - 5 * 60 * 1000) });
    expect(run(storage)).toMatchObject({ shown: false, splashTs: undefined });
    expect(storage.getItem(KEY)).toBe(String(NOW));
  });

  it("shows the splash again after a long absence", () => {
    expect(run(makeStorage({ [KEY]: String(NOW - 9 * HOUR) })).shown).toBe(true);
  });

  it("shows the splash when the stored stamp is in the future (clock moved back)", () => {
    expect(run(makeStorage({ [KEY]: String(NOW + HOUR) })).shown).toBe(true);
  });

  it("shows the splash on a garbage stamp", () => {
    expect(run(makeStorage({ [KEY]: "nope" })).shown).toBe(true);
  });

  it("shows the splash and does not throw when storage is unavailable", () => {
    expect(run(throwingStorage)).toMatchObject({ shown: true, splashTs: String(NOW) });
  });

  it("refreshes the stamp when the page is hidden, so absence counts from last use", () => {
    const storage = makeStorage();
    const clock = { now: NOW };
    run(storage, { clock });
    clock.now = NOW + 9 * HOUR;
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    expect(storage.getItem(KEY)).toBe(String(NOW + 9 * HOUR));
  });

  it("gives the splash its dark background before the bundle runs", () => {
    expect(run(makeStorage(), { prefersDark: true }).background).toBe("rgb(14, 25, 31)"); // dark --n-50, #0E191F
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("follows an explicit light setting over a dark OS preference", () => {
    const result = run(makeStorage({ sowel_theme: "light" }), { prefersDark: true });
    expect(result.background).toBe("rgb(236, 242, 247)"); // light --n-50, #ECF2F7
  });
});

/**
 * #1340: the 8-hour rule hid the splash for good on the phone, where the app is
 * opened several times a day. The installed app shows it on every launch and
 * skips it only on a refresh; a browser tab keeps the rule above.
 */
describe("splash gate, installed app (#1340)", () => {
  const recentVisit = () => makeStorage({ [KEY]: String(NOW - 5 * 60 * 1000) });

  beforeEach(() => {
    document.documentElement.className = "";
    delete document.documentElement.dataset.splashTs;
    document.head.innerHTML = html.match(/<head>([\s\S]*)<\/head>/)![1];
    document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)![1];
  });

  it("shows the splash on a launch minutes after the last use", () => {
    expect(run(recentVisit(), { standalone: true })).toMatchObject({
      shown: true,
      splashTs: String(NOW),
    });
  });

  it("recognises the iOS home-screen app by Safari's flag", () => {
    expect(run(recentVisit(), { iosStandalone: true }).shown).toBe(true);
  });

  it("skips the splash on a refresh of the installed app", () => {
    expect(run(makeStorage(), { standalone: true, navigation: "reload" }).shown).toBe(false);
  });

  it("skips the splash on a refresh long after the last use", () => {
    const storage = makeStorage({ [KEY]: String(NOW - 9 * HOUR) });
    expect(run(storage, { standalone: true, navigation: "reload" }).shown).toBe(false);
  });

  it("skips the splash on a back/forward load", () => {
    expect(run(makeStorage(), { standalone: true, navigation: "back_forward" }).shown).toBe(false);
  });

  it("skips the splash on the way back from an OAuth provider", () => {
    const back = run(makeStorage(), { standalone: true, search: "?oauth_success=1&plugin=x" });
    expect(back.shown).toBe(false);
  });

  it("shows the splash when Navigation Timing is missing", () => {
    expect(run(recentVisit(), { standalone: true, navigation: null }).shown).toBe(true);
  });

  it("leaves a browser tab under the 8-hour rule", () => {
    expect(run(recentVisit(), { navigation: "navigate" }).shown).toBe(false);
  });
});

/** Spec 276: the account's choice, copied on the device, wins over both rules. */
describe("splash gate, animation turned off (spec 276)", () => {
  const OFF = { sowel_startup_animation: "off" };

  beforeEach(() => {
    document.documentElement.className = "";
    delete document.documentElement.dataset.splashTs;
    document.head.innerHTML = html.match(/<head>([\s\S]*)<\/head>/)![1];
    document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)![1];
  });

  it("shows no splash on a launch of the installed app", () => {
    expect(run(makeStorage(OFF), { standalone: true })).toMatchObject({
      shown: false,
      splashTs: undefined,
    });
  });

  it("shows no splash in a tab on a first visit", () => {
    expect(run(makeStorage(OFF)).shown).toBe(false);
  });

  it("reads the key the app writes", () => {
    expect(source).toContain(`"${STARTUP_ANIMATION_KEY}"`);
  });
});

/** Spec 276: a stylesheet or a font from elsewhere held the first paint. */
it("index.html asks no other server for anything", () => {
  expect(html.match(/(?:href|src)="(?:https?:)?\/\/[^"]*"/g) ?? []).toEqual([]);
  expect(html).toMatch(/@font-face\{font-family:Nunito;font-weight:700;src:url\(data:font\/woff2/);
});
