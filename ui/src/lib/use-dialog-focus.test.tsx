import { useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import { render, screen, userEvent } from "../test-utils";
import { useDialogFocus } from "./use-dialog-focus";

function Box({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocus(ref);
  return (
    <div ref={ref} role="dialog" tabIndex={-1}>
      <input aria-label="first" />
      <button onClick={onClose}>last</button>
    </div>
  );
}
function Page() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>open</button>
      {open && <Box onClose={() => setOpen(false)} />}
      <button>behind</button>
    </>
  );
}

describe("useDialogFocus", () => {
  it("gives it back to a button that was disabled while the dialog was coming", async () => {
    const user = userEvent.setup();
    render(<Page />);
    const open = screen.getByText("open");
    open.addEventListener("click", () => open.blur(), { capture: true });
    await user.click(open);
    await user.click(screen.getByText("last"));
    expect(document.activeElement).toBe(open);
  });

  it("takes the focus, keeps it, and gives it back", async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(screen.getByText("open"));
    const box = screen.getByRole("dialog");
    expect(box.contains(document.activeElement)).toBe(true);
    for (let i = 0; i < 4; i++) {
      await user.tab();
      expect(box.contains(document.activeElement)).toBe(true);
    }
    await user.tab({ shift: true });
    expect(box.contains(document.activeElement)).toBe(true);
    await user.click(screen.getByText("last"));
    expect(document.activeElement).toBe(screen.getByText("open"));
  });
});
