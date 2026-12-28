import { describe, expect, it, vi } from "vitest";
import { sendAll } from "./light-modules";

const sends = [
  { alias: "state", value: "ON" },
  { alias: "state_2", value: "on" },
];

describe("sendAll", () => {
  it("sends each order once, in order", async () => {
    const execute = vi.fn(async () => {});
    await sendAll(sends.slice(0, 1), execute);
    expect(execute.mock.calls).toEqual([["state", "ON"]]);
    await sendAll(sends, execute);
    expect(execute.mock.calls.slice(1)).toEqual([
      ["state", "ON"],
      ["state_2", "on"],
    ]);
  });

  it.each(["state", "state_2"])("tries the others when %s fails, then says why", async (dead) => {
    const reached: string[] = [];
    const execute = async (alias: string) => {
      if (alias === dead) throw new Error(`${alias} is offline`);
      await Promise.resolve();
      reached.push(alias);
    };
    await expect(sendAll(sends, execute)).rejects.toThrow(`${dead} is offline`);
    expect(reached).toHaveLength(1);
    expect(reached).not.toContain(dead);
  });
});
