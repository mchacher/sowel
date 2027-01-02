import { expect, it, vi } from "vitest";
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
