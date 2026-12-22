import type { DockerHost } from "./docker-host.js";
import { isSerialDevicePath } from "./container-spec.js";
import type { SerialDevice } from "../shared/types.js";

/** Already on the host once a self-update ran, so usually nothing to pull. */
const HELPER_IMAGE = "docker:25-cli";
const HELPER_TIMEOUT_MS = 30_000;

/**
 * One line per device: `by-id name|vendor:product`. The ids come from /sys,
 * which every container sees read-only; the names, from /dev, mounted read-only.
 */
const LIST_SCRIPT = [
  "cd /host/dev/serial/by-id 2>/dev/null || exit 0",
  "for link in *; do",
  '  [ -L "$link" ] || continue',
  '  tty=$(basename "$(readlink "$link")")',
  '  dir=$(readlink -f "/sys/class/tty/$tty/device" 2>/dev/null)',
  "  id=",
  '  while [ -n "$dir" ] && [ "$dir" != "/" ]; do',
  '    if [ -f "$dir/idVendor" ]; then',
  '      id="$(cat "$dir/idVendor"):$(cat "$dir/idProduct")"; break',
  "    fi",
  '    dir=$(dirname "$dir")',
  "  done",
  '  echo "$link|$id"',
  "done",
].join("\n");

/**
 * Coordinators whose adapter type is certain from their USB name. A bare
 * USB-serial chip (CP2102, CH340) says nothing: the same one sits in Zigbee and
 * in LoRa dongles, so the admin chooses.
 */
const KNOWN_COORDINATORS: Array<{ name: RegExp; adapter: string }> = [
  { name: /Sonoff_Zigbee_3\.0_USB_Dongle_Plus_V2/i, adapter: "ember" },
  { name: /Sonoff_Zigbee_3\.0_USB_Dongle_Plus/i, adapter: "zstack" },
  { name: /SMLIGHT_SLZB-07/i, adapter: "ember" },
  { name: /ConBee/i, adapter: "deconz" },
  { name: /ZiGate/i, adapter: "zigate" },
];

export function parseSerialDevices(output: string): Array<Omit<SerialDevice, "usedBy">> {
  const devices: Array<Omit<SerialDevice, "usedBy">> = [];
  for (const line of output.split("\n")) {
    const [link, id] = line.trim().split("|");
    const path = `/dev/serial/by-id/${link}`;
    if (!link || !isSerialDevicePath(path)) continue;
    devices.push({
      path,
      name: link
        .replace(/^usb-/, "")
        .replace(/-if\d+(-port\d+)?$/, "")
        .replace(/_/g, " "),
      usbId: /^[0-9a-f]{4}:[0-9a-f]{4}$/.test(id ?? "") ? id : null,
      adapter: KNOWN_COORDINATORS.find((known) => known.name.test(link))?.adapter ?? null,
    });
  }
  return devices;
}

/** The serial devices plugged into the host (FR15). */
export async function listSerialDevices(
  docker: DockerHost,
  labels: Record<string, string>,
): Promise<Array<Omit<SerialDevice, "usedBy">>> {
  const output = await docker.runOnce({
    image: HELPER_IMAGE,
    cmd: ["sh", "-c", LIST_SCRIPT],
    binds: ["/dev:/host/dev:ro"],
    labels,
    timeoutMs: HELPER_TIMEOUT_MS,
  });
  return parseSerialDevices(output);
}
