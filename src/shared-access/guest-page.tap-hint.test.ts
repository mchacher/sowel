import { describe, it, expect } from "vitest";
import { JSDOM } from "jsdom";
import { GUEST_CSS, GUEST_JS, guestHtml } from "./guest-page.js";

// ============================================================
// Spec 181 R5.25 — a tap on the disc teaches the gesture.
//
// The served script runs on a DOM with a fake clock and a recording stand-in
// for the Web Animations API, which jsdom does not have.
// ============================================================

interface Opts {
  lang?: string;
  reduce?: boolean;
  opened?: boolean;
  open?: Record<string, unknown>;
  /** How high (px) a running animation holds the disc when a finger lands on it. */
  caughtAt?: number;
}

function page(opts: Opts = {}) {
  const dom = new JSDOM(guestHtml({ name: "Gîte", version: "1" }), {
    url: "https://house.example/access/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const w = dom.window as unknown as Record<string, unknown> & {
    eval: (code: string) => void;
    document: Document;
    navigator: Navigator;
    localStorage: Storage;
    MouseEvent: typeof MouseEvent;
    HTMLElement: typeof HTMLElement;
  };
  const timers: { at: number; fn: () => void }[] = [];
  let now = 0;
  w.setTimeout = (fn: () => void, ms = 0) => timers.push({ at: now + ms, fn });
  w.requestAnimationFrame = () => 0;
  w.matchMedia = () => ({ matches: !!opts.reduce });
  Object.defineProperty(w.navigator, "languages", { get: () => [opts.lang ?? "fr-FR"] });
  w.localStorage.setItem("sowel-shared-access", "tok");
  if (opts.opened) w.localStorage.setItem("sowel-shared-access-opened", "1");

  if (opts.caughtAt !== undefined) {
    const m42 = -opts.caughtAt;
    w.DOMMatrix = function () {
      return { m42 };
    };
  }

  const played: { el: string; frames: Keyframe[]; options: KeyframeAnimationOptions }[] = [];
  const cancelled: string[] = [];
  const animations: Animation[] = [];
  w.HTMLElement.prototype.animate = function (
    this: HTMLElement,
    frames: Keyframe[],
    options: KeyframeAnimationOptions,
  ) {
    const el = this.className;
    played.push({ el, frames, options });
    const anim = { cancel: () => cancelled.push(el), onfinish: null } as unknown as Animation;
    animations.push(anim);
    return anim;
  };

  let opens = 0;
  w.fetch = (url: string) => {
    const path = url.replace(/^api\//, "");
    let body: unknown = {};
    if (path === "open") {
      opens++;
      body = opts.open ?? { ok: true };
    } else if (path === "session") {
      body = {
        status: "live",
        label: "Gîte",
        gates: [{ id: "g1", name: "Portail" }],
        validUntil: null,
        travelS: 30,
        presses: [],
      };
    }
    return Promise.resolve({ status: 200, json: () => Promise.resolve(body) });
  };
  w.eval(GUEST_JS);
  const doc = w.document;
  const flush = async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  };
  const orb = () => doc.querySelector(".orb") as HTMLElement;
  const fire = (type: string, x: number, y: number) =>
    orb().dispatchEvent(
      Object.assign(new w.MouseEvent(type, { bubbles: true, clientX: x, clientY: y }), {}),
    );
  return {
    doc,
    played,
    cancelled,
    /** The demonstration ends by itself. */
    finishDemo: () =>
      animations.forEach((a) => a.onfinish?.(null as unknown as AnimationPlaybackEvent)),
    opens: () => opens,
    storage: () => w.localStorage.getItem("sowel-shared-access-opened"),
    async ready() {
      await flush();
    },
    async advance(ms: number) {
      now += ms;
      for (const t of timers.filter((x) => x.at <= now)) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
      await flush();
    },
    down: (x = 100, y = 300) => fire("pointerdown", x, y),
    move: (x: number, y: number) => fire("pointermove", x, y),
    up: (x = 100, y = 300) => fire("pointerup", x, y),
    lost: () => fire("lostpointercapture", 0, 0),
    msg: () => doc.getElementById("msg")!,
    chevrons: () => doc.querySelector(".guide")!,
    hint: () => doc.querySelector(".orb .hint")!,
  };
}

describe("guest page — a tap on the disc teaches the gesture (R5.25)", () => {
  it("a tap shows the line, lights the chevrons and plays the fingertip demonstration, twice", async () => {
    const p = page();
    await p.ready();
    p.down();
    p.up(103, 296);
    expect(p.msg().textContent).toBe(
      "Posez le doigt sur le disque et faites-le glisser vers le haut.",
    );
    expect(p.msg().className).toContain("help");
    expect(p.chevrons().classList.contains("lit")).toBe(true);
    expect(p.hint().classList.contains("lit")).toBe(true);
    expect(p.played.map((a) => a.el)).toEqual(["orb", "finger"]);
    expect(p.played.every((a) => a.options.iterations === 2 && a.options.duration === 1300)).toBe(
      true,
    );
    expect(p.opens()).toBe(0);
  });

  it("speaks English on a phone that is not set to French", async () => {
    const p = page({ lang: "en-GB" });
    await p.ready();
    p.down();
    p.up();
    expect(p.msg().textContent).toBe("Put your finger on the disc and slide it upward.");
  });

  it("plays on every tap, not only the first", async () => {
    const p = page();
    await p.ready();
    for (let i = 0; i < 3; i++) {
      p.down();
      p.up();
      p.finishDemo();
    }
    expect(p.played.filter((a) => a.el === "finger")).toHaveLength(3);
  });

  it("a pull released short is not a tap: it falls back without the demonstration", async () => {
    const p = page();
    await p.ready();
    p.down(100, 300);
    p.move(100, 250);
    p.up(100, 250);
    expect(p.played).toHaveLength(0);
    expect(p.msg().textContent).toBe("");
    expect(p.opens()).toBe(0);
  });

  it("the line clears as soon as the disc is moved beyond the slop", async () => {
    const p = page();
    await p.ready();
    p.down();
    p.up();
    expect(p.msg().textContent).not.toBe("");
    p.down();
    p.move(100, 295);
    expect(p.msg().textContent).not.toBe("");
    p.move(100, 280);
    expect(p.msg().textContent).toBe("");
  });

  it("a finger landing while the disc is still near its socket is a tap: the demonstration starts over", async () => {
    const p = page();
    await p.ready();
    p.down();
    p.up();
    p.down();
    expect(p.cancelled).toEqual(["orb", "finger"]);
    p.up();
    expect(p.played.filter((a) => a.el === "finger")).toHaveLength(2);
    expect(p.opens()).toBe(0);
  });

  it("a finger catching the disc high is not a tap, and a release on the spot sends nothing", async () => {
    const p = page({ caughtAt: 94 });
    await p.ready();
    p.down();
    p.up();
    p.down();
    p.up();
    expect(p.played).toHaveLength(2);
    expect(p.opens()).toBe(0);
  });

  it("caught high, a twitch does not open; a pull of the finger's own does", async () => {
    const p = page({ caughtAt: 94 });
    await p.ready();
    p.down();
    p.up();
    p.down(100, 300);
    p.move(100, 270);
    p.up(100, 270);
    await p.ready();
    expect(p.opens()).toBe(0);
    p.down();
    p.up();
    p.down(100, 300);
    p.move(100, 255);
    p.up(100, 255);
    await p.ready();
    expect(p.opens()).toBe(1);
  });

  it("the pointer capture lost after the finger lifts is not a second tap", async () => {
    const p = page();
    await p.ready();
    p.down();
    p.up();
    p.lost();
    expect(p.played.filter((a) => a.el === "finger")).toHaveLength(1);
  });

  it("a full pull still sends the command, and the line leaves with it", async () => {
    const p = page();
    await p.ready();
    p.down();
    p.up();
    p.down(100, 300);
    p.move(100, 150);
    p.up(100, 150);
    await p.ready();
    expect(p.opens()).toBe(1);
    expect(p.msg().textContent).toBe("");
  });

  it("a refusal keeps the refusal colour", async () => {
    const p = page({ open: { ok: false, reason: "not_yet", activeAt: null } });
    await p.ready();
    p.down(100, 300);
    p.move(100, 150);
    p.up(100, 150);
    await p.ready();
    expect(p.msg().className).toBe("msg");
    expect(p.msg().textContent).not.toBe("");
  });

  it("reduced motion: the chevrons and the line, no movement at all", async () => {
    const p = page({ reduce: true });
    await p.ready();
    p.down();
    p.up();
    expect(p.msg().textContent).not.toBe("");
    expect(p.chevrons().classList.contains("lit")).toBe(true);
    expect(p.played).toHaveLength(0);
    await p.advance(2000);
    expect(p.chevrons().classList.contains("lit")).toBe(false);
  });

  it("the stylesheet gives the fingertip, the lit chevrons and a motionless reduced-motion variant", () => {
    expect(GUEST_CSS).toMatch(/\.finger\{[^}]*border-radius:50%/);
    expect(GUEST_CSS).toContain(".guide.lit svg");
    expect(GUEST_CSS).toMatch(
      /prefers-reduced-motion:reduce\)\{[^@]*\.guide\.lit svg\{animation:none\}/,
    );
    expect(GUEST_CSS).toMatch(/\.msg\.help\{color:var\(--glow2\)\}/);
  });
});

describe("guest page — the disc jumps once on arrival until the phone has opened (R5.25)", () => {
  it("jumps 0.6 s after the page shows, once, while this phone has never opened", async () => {
    const p = page();
    await p.ready();
    expect(p.played).toHaveLength(0);
    await p.advance(600);
    expect(p.played.map((a) => a.el)).toEqual(["orb"]);
    expect(p.played[0].options.duration).toBe(720);
  });

  it("does not jump on a phone that has already opened", async () => {
    const p = page({ opened: true });
    await p.ready();
    await p.advance(1000);
    expect(p.played).toHaveLength(0);
  });

  it("does not jump under reduced motion", async () => {
    const p = page({ reduce: true });
    await p.ready();
    await p.advance(1000);
    expect(p.played).toHaveLength(0);
  });

  it("remembers the phone has opened only after a successful send", async () => {
    const refused = page({ open: { ok: false, reason: "not_yet" } });
    await refused.ready();
    refused.down(100, 300);
    refused.move(100, 150);
    refused.up(100, 150);
    await refused.ready();
    expect(refused.storage()).toBeNull();

    const sent = page();
    await sent.ready();
    sent.down(100, 300);
    sent.move(100, 150);
    sent.up(100, 150);
    await sent.ready();
    expect(sent.storage()).toBe("1");
  });
});
