import { expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAnnexes } from "../../store/useAnnexes";
import { sendAll } from "../../lib/light-modules";
import { useAnnexOrders } from "./useAnnexOrders";

it("one press, two orders: the one that worked does not hide why the other failed", async () => {
  useAnnexes.setState({ loaded: true, annexes: [] });
  let accept = () => {};
  const exec = (alias: string) =>
    alias === "state"
      ? Promise.reject(new Error("refused"))
      : new Promise<void>((resolve) => (accept = resolve));
  const { result } = renderHook(() => useAnnexOrders({ id: "e", annexId: "a" }, exec));
  const sends = ["state", "state_2"].map((alias) => ({ alias, value: "ON" }));

  await act(async () => {
    const press = sendAll(sends, result.current.exec).catch(() => {});
    await Promise.resolve();
    accept();
    await press;
  });
  expect(result.current.failure).not.toBeNull();
});
