import { createReadStream, createWriteStream } from "node:fs";
import { cp, mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { posix, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { extract, pack } from "tar-stream";
import type { ServiceManifest } from "../shared/types.js";
import type { DockerHost } from "./docker-host.js";

type DataHost = Pick<DockerHost, "getArchive" | "putArchive">;
type DataPaths = Exclude<ServiceManifest["backup"], false>;

/** Thrown when the data is larger than what the caller accepts. */
export class ServiceDataTooLargeError extends Error {
  constructor(public readonly maxBytes: number) {
    super(`its data is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`);
    this.name = "ServiceDataTooLargeError";
  }
}

const fileOf = (dir: string, index: number): string => resolve(dir, `${index}.tar`);

/**
 * Copy a service's data out of its container, running or stopped: one tar per
 * backup path, `0.tar`, `1.tar`… The folder appears whole or not at all, and
 * is readable by Sowel alone: it carries network keys and passwords.
 *
 * Returns the size of the files copied.
 */
export async function saveServiceData(
  docker: DataHost,
  container: string,
  { paths, exclude }: DataPaths,
  dir: string,
  maxBytes = Infinity,
): Promise<number> {
  const partial = `${dir}.partial`;
  await rm(partial, { recursive: true, force: true });
  await mkdir(partial, { recursive: true, mode: 0o700 });
  let total = 0;
  try {
    for (const [index, path] of paths.entries()) {
      // Docker names the entries from the last part of the path asked for.
      const parent = posix.dirname(path);
      const excluded = (name: string): boolean => {
        const full = posix.join(parent, name);
        return exclude.some((e) => full === e || full.startsWith(`${e}/`));
      };
      const from = extract();
      const to = pack();
      const source = await docker.getArchive(container, path);
      // All awaited, then the cause told first: one that fails brings down the
      // others, with errors that say nothing.
      const [read, written, copied] = await Promise.allSettled([
        pipeline(source, from),
        pipeline(to, createWriteStream(fileOf(partial, index), { mode: 0o600 })),
        (async () => {
          try {
            for await (const entry of from) {
              if (excluded(entry.header.name)) {
                entry.resume();
                continue;
              }
              total += entry.header.size ?? 0;
              if (total > maxBytes) throw new ServiceDataTooLargeError(maxBytes);
              await pipeline(entry, to.entry(entry.header));
            }
            to.finalize();
          } catch (err) {
            from.destroy(err as Error);
            to.destroy(err as Error);
            throw err;
          }
        })(),
      ]);
      for (const end of [written, read, copied]) if (end.status === "rejected") throw end.reason;
    }
    await rm(dir, { recursive: true, force: true });
    await rename(partial, dir);
    return total;
  } catch (err) {
    await rm(partial, { recursive: true, force: true });
    throw err;
  }
}

const INSTANCE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * The folder of an instance under `root`: the one place its id becomes a path.
 * Folders made here are removed with all they hold, and an id can come from a
 * restored backup.
 */
export function instanceFolder(root: string, id: string): string {
  if (!INSTANCE_ID.test(id)) throw new Error("Invalid service instance id");
  const folder = resolve(root, id);
  if (!folder.startsWith(resolve(root) + sep)) throw new Error("Invalid service instance id");
  return folder;
}

/** Duplicate a copy, unless it is larger than the caller accepts. */
export async function copyServiceData(from: string, to: string, maxBytes: number): Promise<void> {
  let total = 0;
  for (const file of await readdir(from)) total += (await stat(resolve(from, file))).size;
  if (total > maxBytes) throw new ServiceDataTooLargeError(maxBytes);
  await cp(from, to, { recursive: true });
}

/** Read a copy to its end before relying on it: every tar there, and whole. */
export async function checkServiceData({ paths }: DataPaths, dir: string): Promise<void> {
  for (const index of paths.keys()) {
    const tar = extract();
    await Promise.all([
      pipeline(createReadStream(fileOf(dir, index)), tar),
      (async () => {
        for await (const entry of tar) entry.resume();
      })(),
    ]);
  }
}

/** Put back what `saveServiceData` copied, over what the container has. */
export async function loadServiceData(
  docker: DataHost,
  container: string,
  { paths }: DataPaths,
  dir: string,
): Promise<void> {
  for (const [index, path] of paths.entries()) {
    // Opened first, and listened to: Docker's client does not hear the errors of
    // what it is given, and an unheard one would stop Sowel.
    const file = await open(fileOf(dir, index));
    const source = file.createReadStream();
    try {
      await new Promise<void>((done, failed) => {
        source.on("error", failed);
        docker.putArchive(container, posix.dirname(path), source).then(done, failed);
      });
    } finally {
      source.destroy();
    }
  }
}
