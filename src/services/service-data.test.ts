import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extract, pack } from "tar-stream";
import {
  checkServiceData,
  instanceFolder,
  loadServiceData,
  saveServiceData,
  ServiceDataTooLargeError,
} from "./service-data.js";

const BACKUP = { paths: ["/app/data"], exclude: ["/app/data/log"] };

describe("service data", () => {
  let root: string;
  let dir: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "sowel-data-"));
    dir = join(root, "i1");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const docker = (files: Record<string, string>) => {
    const put: Array<{ path: string; name: string; uid?: number }> = [];
    return {
      put,
      getArchive: async () => {
        const tar = pack();
        tar.entry({ name: "data/", type: "directory" });
        for (const [name, text] of Object.entries(files)) tar.entry({ name, uid: 1883 }, text);
        tar.finalize();
        return tar as unknown as NodeJS.ReadableStream;
      },
      putArchive: async (_: string, path: string, source: Buffer | NodeJS.ReadableStream) => {
        const tar = extract();
        (source as NodeJS.ReadableStream).pipe(tar);
        for await (const entry of tar) {
          put.push({ path, name: entry.header.name, uid: entry.header.uid });
          entry.resume();
        }
      },
    };
  };

  it("copies out and back in, owners kept, excluded paths left out", async () => {
    const host = docker({
      "data/database.db": "x".repeat(200_000),
      "data/log/a.log": "no",
      "data/logbook": "yes",
    });
    expect(await saveServiceData(host, "c", BACKUP, dir)).toBe(200_003);
    expect(statSync(join(dir, "0.tar")).mode & 0o777).toBe(0o600);
    await loadServiceData(host, "c", BACKUP, dir);
    expect(host.put.map((f) => [f.path, f.name])).toEqual([
      ["/app", "data/"],
      ["/app", "data/database.db"],
      ["/app", "data/logbook"],
    ]);
    expect(host.put[1].uid).toBe(1883);
  });

  it("tells the cause when the copy cannot be written", async () => {
    writeFileSync(join(root, "file"), "");
    await expect(
      saveServiceData(docker({ "data/a": "x" }), "c", BACKUP, join(root, "file", "i")),
    ).rejects.toThrow(/ENOTDIR/);
  });

  it("does not trust a copy cut short or missing", async () => {
    await saveServiceData(docker({ "data/a": "x".repeat(5000) }), "c", BACKUP, dir);
    await checkServiceData(BACKUP, dir);
    truncateSync(join(dir, "0.tar"), 2000);
    await expect(checkServiceData(BACKUP, dir)).rejects.toThrow();
    rmSync(join(dir, "0.tar"));
    await expect(checkServiceData(BACKUP, dir)).rejects.toThrow(/ENOENT/);
  });

  it("over the limit or cut short, keeps the previous copy whole", async () => {
    mkdirSync(dir);
    writeFileSync(join(dir, "0.tar"), "previous");
    await expect(
      saveServiceData(docker({ "data/big": "x".repeat(5000) }), "c", BACKUP, dir, 1000),
    ).rejects.toThrow(ServiceDataTooLargeError);
    expect(statSync(join(dir, "0.tar")).size).toBe(8);
    expect(existsSync(`${dir}.partial`)).toBe(false);
  });
});

describe("instanceFolder", () => {
  it("makes a path of an instance id, and of nothing else", () => {
    const id = "f18baca8-1804-4968-a106-bbe0b79296e5";
    expect(instanceFolder("/data/snapshots", id)).toBe(`/data/snapshots/${id}`);
    for (const bad of ["", ".", "..", "../..", "/etc", `../${id}`, `${id}/..`]) {
      expect(() => instanceFolder("/data/snapshots", bad)).toThrow(/Invalid service instance id/);
    }
  });
});
