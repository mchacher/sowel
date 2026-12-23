import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ServiceInstanceView } from "../../types";
import { btnSecondary } from "../shared-access/ui";

const KEY = "sowel-services-undone-read";

const readAt = (id: string): string | null => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>)[id] ?? null;
  } catch {
    return null;
  }
};

/**
 * The last change of a service did not work: Sowel put the former settings back,
 * which a page opened afterwards would not tell. Until it is closed.
 */
export function UndoneNotice({ service }: { service: ServiceInstanceView }) {
  const { t } = useTranslation();
  const [read, setRead] = useState(() => readAt(service.id));
  const { undone } = service;
  if (!undone || service.busy || undone.at === read) return null;
  const close = () => {
    setRead(undone.at);
    try {
      const all = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>;
      localStorage.setItem(KEY, JSON.stringify({ ...all, [service.id]: undone.at }));
    } catch {
      // Closed for this page only.
    }
  };
  return (
    <section className="card p-4 space-y-3">
      <p className="text-body font-semibold text-text">
        {t("connections.settings.undone", { name: service.name })}
      </p>
      <pre className="p-2 max-h-40 overflow-auto whitespace-pre-wrap break-words bg-background rounded-sm font-mono text-micro text-text-secondary">
        {undone.message}
      </pre>
      <button type="button" className={btnSecondary} onClick={close}>
        {t("common.close")}
      </button>
    </section>
  );
}
