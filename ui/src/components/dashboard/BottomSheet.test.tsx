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
