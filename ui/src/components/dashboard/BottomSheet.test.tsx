import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "../../test-utils";
import { BottomSheet } from "./BottomSheet";

// Spec 256 — a tall panel scrolls: a finger that scrolls it back up must not close it.
it.each([
  ["stays open when its content is scrolled", "text", 80, 0],
  ["closes from the top of its content", "text", 0, 1],
  ["closes from its header, wherever the content is", "Title", 80, 1],
])("%s", (_name, from, scrollTop, closed) => {
  const onClose = vi.fn();
  render(
    <BottomSheet open onClose={onClose} title="Title">
      <p>text</p>
    </BottomSheet>,
  );
  screen.getByText("text").parentElement!.scrollTop = scrollTop;
  const target = screen.getByText(from);
  fireEvent.touchStart(target, { touches: [{ clientY: 100 }] });
  fireEvent.touchMove(target, { touches: [{ clientY: 260 }] });
  fireEvent.touchEnd(target);
  expect(onClose).toHaveBeenCalledTimes(closed);
});

// #1764 — on a computer the handle follows the mouse, and only the handle does.
it.each([
  ["closes after a long drag of the handle", "handle", [260], 1],
  ["stays open after a short drag", "handle", [150], 0],
  ["stays open when the handle is dragged back up", "handle", [260, 50], 0],
  ["stays open when the mouse drags inside the content", "text", [260], 0],
])("mouse: %s", (_name, from, path, closed) => {
  const onClose = vi.fn();
  render(
    <BottomSheet open onClose={onClose} title="Title">
      <p>text</p>
    </BottomSheet>,
  );
  const target = from === "handle" ? screen.getByTestId("sheet-handle") : screen.getByText(from);
  target.setPointerCapture = () => {}; // the test DOM refuses a synthetic pointer
  const mouse = { pointerType: "mouse", button: 0, buttons: 1 };
  fireEvent.pointerDown(target, { ...mouse, clientY: 100 });
  for (const clientY of path) fireEvent.pointerMove(target, { ...mouse, clientY });
  fireEvent.pointerUp(target, mouse);
  expect(onClose).toHaveBeenCalledTimes(closed);
});

it("mouse: does not follow a mouse that only hovers after a lost release", () => {
  render(
    <BottomSheet open onClose={() => {}} title="Title">
      <p>text</p>
    </BottomSheet>,
  );
  const handle = screen.getByTestId("sheet-handle");
  handle.setPointerCapture = () => {};
  const mouse = { pointerType: "mouse", button: 0 };
  fireEvent.pointerDown(handle, { ...mouse, buttons: 1, clientY: 100 });
  fireEvent.pointerMove(handle, { ...mouse, buttons: 0, clientY: 150 });
  fireEvent.pointerMove(handle, { ...mouse, buttons: 0, clientY: 180 });
  expect(handle.parentElement!.style.transform).toBe("");
});

// #1766 — dragged by its handle, the sheet goes from 60 % to 90 % of the screen and back.
describe("expanding", () => {
  let contentHeight: number;
  let clock = 0;
  let now: () => number;
  beforeEach(() => {
    // A 1000 px screen: 600 px at the usual height, 900 px expanded.
    contentHeight = 2000;
    now = () => (clock += 1000); // slow moves, no flick
    vi.spyOn(performance, "now").mockImplementation(() => now());
    vi.stubGlobal("innerHeight", 1000);
    const proto = HTMLElement.prototype;
    vi.spyOn(proto, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("max-h-[90dvh]") ? 900 : 600;
    });
    vi.spyOn(proto, "scrollHeight", "get").mockImplementation(() => contentHeight);
    vi.spyOn(proto, "clientHeight", "get").mockReturnValue(500);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const sheet = (onClose = () => {}, open = true) => (
    <BottomSheet open={open} onClose={onClose} title="Title">
      <p>text</p>
    </BottomSheet>
  );
  const handle = () => screen.getByTestId("sheet-handle");
  const panel = () => handle().parentElement!;
  const isExpanded = () => panel().classList.contains("max-h-[90dvh]");
  const mouse = { pointerType: "mouse", button: 0, buttons: 1 };
  function pull(by: "mouse" | "touch", target: HTMLElement, distance: number) {
    target.setPointerCapture = () => {};
    const clientY = 400 + distance;
    if (by === "mouse") {
      fireEvent.pointerDown(target, { ...mouse, clientY: 400 });
      fireEvent.pointerMove(target, { ...mouse, clientY });
    } else {
      fireEvent.touchStart(target, { touches: [{ clientY: 400 }] });
      fireEvent.touchMove(target, { touches: [{ clientY }] });
    }
  }
  function drag(by: "mouse" | "touch", target: HTMLElement, distance: number) {
    pull(by, target, distance);
    if (by === "mouse") fireEvent.pointerUp(target, mouse);
    else fireEvent.touchEnd(target);
  }

  it.each(["mouse", "touch"] as const)("grows after a long drag up only (%s)", (by) => {
    render(sheet());
    drag(by, handle(), -50);
    expect(isExpanded()).toBe(false);
    drag(by, handle(), -200);
    expect(isExpanded()).toBe(true);
  });

  it("keeps its height when a finger scrolls its content", () => {
    render(sheet());
    drag("touch", screen.getByText("text"), -200);
    expect(isExpanded()).toBe(false);
  });

  it.each([
    ["stays expanded after a short drag down", 50, true, 0],
    ["goes back to its usual height", 200, false, 0],
    ["closes when dragged further down", 420, true, 1],
  ])("%s", (_name, distance, expanded, closed) => {
    const onClose = vi.fn();
    render(sheet(onClose));
    drag("mouse", handle(), -200);
    drag("mouse", handle(), distance);
    expect(isExpanded()).toBe(expanded);
    expect(onClose).toHaveBeenCalledTimes(closed);
  });

  it("gives a little at its full height, then goes back", () => {
    render(sheet());
    pull("mouse", handle(), -390); // growing, it stops at 900 px without stretching
    expect(panel().style.minHeight).toBe("900px");
    fireEvent.pointerUp(handle(), mouse);
    pull("mouse", handle(), -300);
    const pulled = parseFloat(panel().style.minHeight);
    expect(pulled).toBeGreaterThan(900);
    expect(pulled).toBeLessThan(960);
    fireEvent.pointerUp(handle(), mouse);
    expect(panel().style.minHeight).toBe("");
    expect(isExpanded()).toBe(true);
  });

  it("does not expand when its content already fits", () => {
    contentHeight = 500;
    render(sheet());
    drag("mouse", handle(), -200);
    expect(isExpanded()).toBe(false);
  });

  it("follows a short flick, up then down", () => {
    now = () => (clock += 10);
    render(sheet());
    const flick = (distance: number) => {
      pull("mouse", handle(), distance / 2);
      fireEvent.pointerMove(handle(), { ...mouse, clientY: 400 + distance });
      fireEvent.pointerUp(handle(), mouse);
    };
    flick(-50);
    expect(isExpanded()).toBe(true);
    flick(50);
    expect(isExpanded()).toBe(false);
  });

  it("slides out before it closes", () => {
    const animation = {} as Animation;
    HTMLElement.prototype.animate = () => animation;
    try {
      const onClose = vi.fn();
      render(sheet(onClose));
      drag("mouse", handle(), 200);
      expect(onClose).not.toHaveBeenCalled();
      animation.onfinish!({} as AnimationPlaybackEvent);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    }
  });

  it("opens again at its usual height", () => {
    const { rerender } = render(sheet());
    drag("mouse", handle(), -200);
    rerender(sheet(undefined, false));
    rerender(sheet());
    expect(isExpanded()).toBe(false);
  });

  it("switches height on a click, but not on the click that ends a drag", () => {
    render(sheet());
    const click = () => fireEvent.click(handle(), { detail: 1 });
    drag("mouse", handle(), 0);
    click();
    expect(isExpanded()).toBe(true);
    drag("mouse", handle(), 2); // a hand that shakes a little still clicks
    click();
    expect(isExpanded()).toBe(false);
    drag("mouse", handle(), -200);
    click();
    expect(isExpanded()).toBe(true);
  });

  it("switches height from the keyboard, even after a drag", () => {
    render(sheet());
    const button = screen.getByRole("button", { expanded: false });
    drag("mouse", handle(), -50);
    fireEvent.click(button, { detail: 0 }); // what Enter and Space send
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(isExpanded()).toBe(true);
    fireEvent.keyDown(button, { key: "ArrowUp" });
    expect(isExpanded()).toBe(true);
    fireEvent.keyDown(button, { key: "ArrowDown" });
    expect(isExpanded()).toBe(false);
    fireEvent.keyDown(button, { key: "ArrowUp" });
    expect(isExpanded()).toBe(true);
  });

  it("keeps its height on a click when its content already fits", () => {
    contentHeight = 500;
    render(sheet());
    fireEvent.click(handle());
    expect(isExpanded()).toBe(false);
  });

  it("forgets a drag that Escape cut short", () => {
    const onClose = vi.fn();
    const { rerender } = render(sheet(onClose));
    pull("mouse", handle(), 200);
    rerender(sheet(onClose, false));
    rerender(sheet(onClose));
    fireEvent.pointerMove(handle(), { ...mouse, buttons: 0, clientY: 400 });
    expect(onClose).not.toHaveBeenCalled();
  });
});
