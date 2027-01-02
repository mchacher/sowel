import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen, userEvent, within } from "../../test-utils";
import i18n from "../../i18n";
import { useWebSocket } from "../../store/useWebSocket";
import { AppLayout } from "./AppLayout";

// #1761 — the More menu shows the handle of a bottom sheet, so it closes like one.
beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  useWebSocket.setState({ connect: () => {}, disconnect: () => {} });
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  ["closes when dragged down", 260, false],
  ["stays open after a short drag", 150, true],
])("%s", async (_name, to, open) => {
  render(
    <MemoryRouter>
      <AppLayout />
    </MemoryRouter>,
  );
  const bar = screen.getByRole("navigation", { name: "Main navigation" });
  await userEvent.click(within(bar).getByRole("button", { name: "More" }));
  const entry = () => screen.queryByRole("button", { name: "Analyse" });
  expect(entry()).toBeTruthy();

  const header = screen.getAllByText("More").find((el) => !bar.contains(el))!;
  fireEvent.touchStart(header, { touches: [{ clientY: 100 }] });
  fireEvent.touchMove(header, { touches: [{ clientY: to }] });
  fireEvent.touchEnd(header);
  expect(entry() !== null).toBe(open);
});
