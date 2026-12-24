/** Which undone change was read, for each service. */
const KEY = "sowel-services-undone-read";

export const undoneReadAt = (id: string): string | null => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>)[id] ?? null;
  } catch {
    return null;
  }
};

/** Do not tell this one again. */
export function markUndoneRead(id: string, at: string): void {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>;
    localStorage.setItem(KEY, JSON.stringify({ ...all, [id]: at }));
  } catch {
    // Closed for this page only.
  }
}
