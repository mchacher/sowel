/**
 * Placeholders of a service manifest (spec 238). No logic and no loops: a value
 * is replaced by another, and an unknown placeholder is an error.
 */

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

export type TemplateValues = Record<string, string>;

export class UnknownPlaceholderError extends Error {
  constructor(public readonly placeholder: string) {
    super(`Unknown placeholder {{${placeholder}}}`);
    this.name = "UnknownPlaceholderError";
  }
}

/** The placeholders of a text, in order. */
export function placeholdersOf(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((match) => match[1]);
}

/** Fill a text. Values are inserted as they are and never expanded again. */
export function fillTemplate(text: string, values: TemplateValues): string {
  return text.replace(PLACEHOLDER, (_, name: string) => {
    if (!Object.hasOwn(values, name)) throw new UnknownPlaceholderError(name);
    return values[name];
  });
}

/**
 * Fill environment variables. A variable that is nothing but one placeholder
 * whose value is empty is left out, so an optional input left blank leaves the
 * service's own default in place instead of setting it to "".
 */
export function fillEnv(env: Record<string, string>, values: TemplateValues): string[] {
  const filled: string[] = [];
  for (const [key, template] of Object.entries(env)) {
    const value = fillTemplate(template, values);
    const single = /^\{\{[^{}]*\}\}$/.test(template.trim());
    if (value === "" && single) continue;
    filled.push(`${key}=${value}`);
  }
  return filled;
}
