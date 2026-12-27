/** A stack leaves nothing behind it, however it ends. */
import { execFileSync, spawn } from "node:child_process";
import { resolve } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { startStack, stopAllStacks } from "./stack.js";

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const containers = () => docker("ps", "-a", "--format", "{{.Names}}").split("\n");
const volumesOf = (container: string) =>
  docker("inspect", "-f", "{{range .Mounts}}{{.Name}} {{end}}", container).split(" ");
const left = (container: string, volumes: string[]) => ({
  containers: containers().filter((c) => c === container),
  volumes: docker("volume", "ls", "-q")
    .split("\n")
    .filter((v) => volumes.includes(v)),
});
const NOTHING = { containers: [], volumes: [] };

afterAll(stopAllStacks);

it("stopped: no container, no volume", async () => {
  const stack = await startStack();
  const volumes = volumesOf(stack.container);
  expect(volumes.length).toBeGreaterThan(0);
  await stack.stop();
  expect(left(stack.container, volumes)).toEqual(NOTHING);
});

it("stopped while starting, as when a hook times out", async () => {
  const before = containers();
  const starting = startStack().then(
    () => "started",
    () => "stopped",
  );
  await new Promise((r) => setTimeout(r, 300));
  const [container] = containers().filter(
    (c) => c.startsWith("sowel-e2e-influx-") && !before.includes(c),
  );
  expect(container).toBeDefined();
  const volumes = volumesOf(container!);
  await stopAllStacks();
  expect(await starting).toBe("stopped");
  expect(left(container!, volumes)).toEqual(NOTHING);
}, 90_000);

it.each(["SIGINT", "SIGTERM", "SIGKILL"] as const)("interrupted by %s", async (signal) => {
  const child = spawn(
    process.execPath,
    [
      ...["--import", "tsx", "--input-type=module", "-e"],
      `const { startStack } = await import("./e2e/home-energy/stack.ts");
       console.log("ready " + (await startStack()).container);
       setInterval(() => {}, 1000);`,
    ],
    { cwd: resolve(import.meta.dirname, "../.."), stdio: ["ignore", "pipe", "inherit"] },
  );
  const container = await new Promise<string>((done, fail) => {
    child.once("exit", () => fail(new Error("the child ended before it was ready")));
    child.stdout.on("data", (d) => {
      const ready = /ready (\S+)/.exec(String(d));
      if (ready) done(ready[1]!);
    });
  });
  const volumes = volumesOf(container);
  const gone = new Promise((r) => child.once("exit", r));
  child.kill(signal);
  await gone;
  await vi.waitFor(() => expect(left(container, volumes)).toEqual(NOTHING), 15_000);
});
