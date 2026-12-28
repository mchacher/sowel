import { expect, it } from "vitest";
import { resolve } from "node:path";
import declarations from "../../../../src/shared/__fixtures__/plugin-declarations.json";
import { currentCategory, currentOrderCategory } from "../../../../src/shared/legacy-on-off";
import type { DataType, DeviceData, DeviceOrder, EquipmentType } from "../../types";
import { computeBindingPlan } from "./bindingUtils";
import { isCompatibleDevice, suggestedTypes } from "./device-types";
import { TYPE_LABELS } from "./equipment-type-meta";

// Spec 271: what every device of the published plugins becomes, frozen. A line
// that moves here is a change on somebody's next equipment: read the diff, then
// accept it with `npx vitest run -u published-devices`.

interface Point {
  key: string;
  type: string;
  category?: string;
  enumValues?: string[];
}
interface Declared {
  data: Point[];
  orders?: Point[];
}

const TYPES = Object.keys(TYPE_LABELS).sort() as EquipmentType[];

/** The device as Sowel stores it. */
const stored = (name: string, d: Declared) => ({
  id: name,
  name,
  data: d.data.map((x) => ({
    ...x,
    id: x.key,
    category: currentCategory(x.category ?? "generic", x.type as DataType),
  })) as unknown as DeviceData[],
  orders: (d.orders ?? []).map((x) => ({
    ...x,
    id: x.key,
    category: currentOrderCategory(x.category),
  })) as unknown as DeviceOrder[],
});

it("the published devices become the same equipments, with the same bindings", async () => {
  const lines: string[] = [];
  const plugins = declarations as unknown as Record<string, { devices: Record<string, Declared> }>;
  for (const [plugin, { devices }] of Object.entries(plugins)) {
    for (const [name, declared] of Object.entries(devices)) {
      const device = stored(`${plugin}, ${name}`, declared);
      lines.push(`# ${device.name}`, `suggested: ${suggestedTypes(device).join(", ")}`);
      // The types that bind the same things share a line.
      const byPlan = new Map<string, EquipmentType[]>();
      for (const type of TYPES.filter((t) => isCompatibleDevice(t, device))) {
        const plan = computeBindingPlan([device], type)
          .map((b) => {
            const from = b.key === b.alias ? b.alias : `${b.alias} <- ${b.key}`;
            return `${b.kind === "order" ? "> " : ""}${from} (${b.category ?? "none"}${b.historized ? ", H" : ""})`;
          })
          .join("; ");
        byPlan.set(plan, [...(byPlan.get(plan) ?? []), type]);
      }
      for (const [plan, types] of byPlan) lines.push(`${types.join(", ")}: ${plan}`);
      lines.push("");
    }
  }
  await expect(lines.join("\n")).toMatchFileSnapshot(
    resolve(import.meta.dirname, "__fixtures__/published-devices.txt"),
  );
});
