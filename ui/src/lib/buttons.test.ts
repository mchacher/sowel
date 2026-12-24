import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as kit from "../components/ui/buttons";

// Spec 247 — one set of buttons (`components/ui/buttons.ts`), and the filled
// blue kept for the button that sends a form or repairs a fault. A button drawn
// by hand would compile and look almost right, so it is searched for here.
const srcRoot = fileURLToPath(new URL("..", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

const FILES = sources(srcRoot).map((path) => ({
  path: path.slice(srcRoot.length),
  text: readFileSync(path, "utf8"),
}));

function filesWith(pattern: RegExp): string[] {
  return FILES.filter(({ text }) => pattern.test(text))
    .map((f) => f.path)
    .sort();
}

describe("buttons", () => {
  it("fills with blue only in the kit, and in what is not a button", () => {
    expect(filesWith(/\bbg-primary-fill\b/)).toEqual([
      "components/connections/SetupProgress.tsx", // progress bar
      "components/equipments/DeviceSelector.tsx", // checkbox
      "components/equipments/ThermostatCard.tsx", // the power of the equipment
      "components/history/RoomHistoryPlot.tsx", // tag on the cursor
      "components/layout/AppLayout.tsx", // avatar
      "components/services/ServiceBits.tsx", // progress bar
      "components/ui/Switch.tsx",
      "components/ui/buttons.ts",
      "pages/ModesPage.tsx", // radio dot
    ]);
  });

  it("fills with red under the pointer only in the kit", () => {
    expect(filesWith(/\bhover:bg-error(\/80|\/90)?(?=[\s"'`])/)).toEqual([
      "components/ui/buttons.ts",
    ]);
  });

  it("draws every page's add button with PageAddButton", () => {
    expect(
      filesWith(/<PageHeader\b[^>]*actions=\{\s*<(button|Link)[^>]*btn(Primary|Add)\b/s),
    ).toEqual([]);
  });

  it("is 40 px on a phone, 36 in a page and 32 in a row", () => {
    for (const [name, cls] of Object.entries(kit)) {
      if (!/^btn/.test(name) || name === "btnText") continue;
      expect(cls, name).toContain("min-h-10");
      expect(cls, name).toContain(name.endsWith("Sm") ? "sm:min-h-8" : "sm:min-h-9");
    }
  });
});
