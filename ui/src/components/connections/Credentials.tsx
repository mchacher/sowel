import { useState } from "react";
import { useTranslation } from "react-i18next";
import { revealServiceSecrets } from "../../api";
import { useServiceActions } from "../services/useServiceActions";
import { Refusal } from "../shared-access/ui";
import { CopyLine } from "./bits";
import { btnSecondary } from "../ui/buttons";

/** The users Sowel made on a service, for a program the admin connects by hand (spec 238, FR19). */
export function Credentials({ id }: { id: string }) {
  const { t } = useTranslation();
  const [secrets, setSecrets] = useState<Record<string, string> | null>(null);
  const { running, error, run } = useServiceActions(id);
  return (
    <section className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-body font-semibold text-text">{t("services.credentials.title")}</h2>
          <p className="text-caption text-text-tertiary">{t("services.credentials.hint")}</p>
        </div>
        <button
          type="button"
          className={btnSecondary}
          disabled={running !== null}
          onClick={() =>
            secrets
              ? setSecrets(null)
              : void run("reveal", async () => setSecrets(await revealServiceSecrets(id)))
          }
        >
          {t(secrets ? "services.credentials.hide" : "services.credentials.show")}
        </button>
      </div>
      {error && <Refusal>{error}</Refusal>}
      {secrets && (
        <dl className="mt-2 divide-y divide-border-light">
          {Object.entries(secrets).map(([user, password]) => (
            <CopyLine key={user} label={user} value={password} />
          ))}
        </dl>
      )}
    </section>
  );
}
