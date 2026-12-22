import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronLeft, Copy } from "lucide-react";
import type { ManualInstall } from "../../types";
import { copyToClipboard } from "../../lib/clipboard";
import { btnSecondary } from "../shared-access/ui";
import { btnLink } from "./ServiceBits";

/** Spec 238 (FR14) — what to save, to run and to type for an install by hand. */
export function ManualResult({ result, onBack }: { result: ManualInstall; onBack: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-5">
      <button
        type="button"
        className={`${btnLink} inline-flex items-center gap-1`}
        onClick={onBack}
      >
        <ChevronLeft size={14} strokeWidth={1.5} />
        {t("services.install.back")}
      </button>
      <p className="text-small text-text-secondary">{t("services.manual.once")}</p>
      <CodeBlock title="docker-compose.override.yml" text={result.compose} />
      {result.files.map((file) => (
        <CodeBlock key={file.path} title={file.path} text={file.content} />
      ))}
      <CodeBlock title={t("services.manual.run")} text="docker compose up -d" />
      {result.provides.map(({ capability, values }) => (
        <section key={capability}>
          <h3 className="text-small font-semibold text-text">{t("services.manual.values")}</h3>
          <dl className="mt-1 divide-y divide-border-light">
            {Object.entries(values).map(([key, value]) => (
              <div key={key} className="flex justify-between gap-4 py-2 text-caption">
                <dt className="text-text-tertiary shrink-0">
                  {t(`services.value.${key}`, { defaultValue: key })}
                </dt>
                <dd className="font-mono text-text break-all text-right">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

function CodeBlock({ title, text }: { title: string; text: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <section>
      <div className="flex items-center justify-between gap-2 mb-1">
        <h3 className="text-small font-semibold text-text break-all">{title}</h3>
        <button
          type="button"
          className={`${btnSecondary} inline-flex items-center gap-1.5 shrink-0`}
          onClick={() => void copyToClipboard(text).then(setCopied)}
        >
          {copied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
          {t(copied ? "services.copied" : "services.copy")}
        </button>
      </div>
      <pre className="p-3 bg-background rounded-md overflow-x-auto font-mono text-micro text-text">
        {text}
      </pre>
    </section>
  );
}
