// Spec 243 (FR10): a new integration or service is data. Its name in the code
// of these pages would be a case of its own, written for it alone.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import plugins from "../../../../plugins/registry.json";
import services from "../../../../services/registry.json";
import capabilities from "../../../../services/capabilities.json";

const SRC = join(__dirname, "../..");
const inFolder = (folder: string) =>
  readdirSync(join(SRC, folder))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|^fixtures\.|^test-house\./.test(f))
    .map((f) => join(folder, f));
const files = [
  ...inFolder("components/connections"),
  ...inFolder("components/services"),
  ...inFolder("pages").filter((f) => /Connection|Service/.test(f)),
  "api/connections.ts",
  "store/useServices.ts",
  "lib/service-text.ts",
  "lib/service-blocked.ts",
  "lib/service-form.ts",
];
const ids = [
  ...(plugins as { id: string; type?: string }[])
    .filter((p) => p.type === "integration")
    .map((p) => p.id),
  ...services.map((s) => s.id),
  ...Object.keys(capabilities),
];

/** What the code says, without what its comments tell. */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

describe("The Connections pages know no integration and no service by name", () => {
  it.each(files)("%s", (file) => {
    const text = code(readFileSync(join(SRC, file), "utf8"));
    const named = ids.filter((id) => new RegExp(`\\b${id}\\b`, "i").test(text));
    expect(named).toEqual([]);
  });

  it("nor do their texts", () => {
    for (const lang of ["en", "fr"]) {
      const text = readFileSync(join(SRC, `i18n/locales/connections.${lang}.json`), "utf8");
      expect(ids.filter((id) => new RegExp(`\\b${id}\\b`, "i").test(text))).toEqual([]);
    }
  });
});
