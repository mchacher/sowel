import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { CircleCheck, CircleX, Loader2 } from "lucide-react";
import type { SetupJob, SetupStep } from "../../types";
import { dismissSetup } from "../../api/connections";
import { apiErrorText } from "../../lib/api-error";
import { useServices } from "../../store/useServices";
import { markUndoneRead } from "../services/undone";
import { Refusal } from "../shared-access/ui";
import { isChange } from "./faults";
import { capabilityName, nameOf, setupErrorDetail, setupErrorText } from "./texts";
import type { ConnectionsHouse } from "./useHouse";
import { btnSecondary } from "../ui/buttons";

const serviceOf = (step: SetupStep | undefined, house: ConnectionsHouse): string | undefined =>
  house.instances.find((i) => i.id === step?.instanceId)?.name ??
  house.services.find((s) => s.id === step?.serviceId)?.name ??
  step?.serviceId;

const stepText = (step: SetupStep, house: ConnectionsHouse, t: TFunction): string => {
  return t(`connections.step.${step.kind}`, {
    service: serviceOf(step, house),
    capability: step.capability && capabilityName(step.capability, house),
    name: step.integrationId && nameOf(step.integrationId, house.entries),
  });
};

/** The setup the server carries: each step, the current one with its detail. */
export function SetupProgress({
  job,
  house,
  adding = false,
}: {
  job: SetupJob;
  house: ConnectionsHouse;
  /** On the form that adds: a second try has nothing left to install, and is no change. */
  adding?: boolean;
}) {
  const { t } = useTranslation();
  const progress = useServices((s) => s.progress);
  const failed = job.status === "failed";
  const detail = failed && setupErrorDetail(job.error);
  const what = !adding && isChange(job) ? "change" : "setup";
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    // The same failure, told once: the notice of the service would repeat it.
    const stopped = job.steps.find((s) => s.status === "failed")?.instanceId;
    const undone = house.instances.find((i) => i.id === stopped)?.undone;
    if (stopped && undone) markUndoneRead(stopped, undone.at);
    return dismissSetup()
      .then(() => useServices.setState({ setup: null }))
      .catch((err) => setError(apiErrorText(err, t)));
  };
  return (
    <section>
      <h2 className="text-lead font-semibold text-text mb-2">
        {t(`connections.${what}.${job.status}`)}
      </h2>
      <ol className="card divide-y divide-border-light" aria-live="polite">
        {job.steps.map((step, i) => {
          const live =
            step.status === "running" && step.instanceId
              ? progress[step.instanceId]?.at(-1)
              : undefined;
          return (
            <li key={i} className="flex gap-3 px-4 py-3">
              <span className="mt-0.5 shrink-0">
                <StepIcon status={step.status} />
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={`text-body ${step.status === "pending" ? "text-text-tertiary" : "text-text"}`}
                >
                  {stepText(step, house, t)}
                </p>
                {live && (
                  <p className="text-caption text-text-tertiary tabular-nums">
                    {t(`services.step.${live.step}`)}
                    {live.percent !== undefined &&
                      ` ${t("connections.percent", { value: Math.round(live.percent) })}`}
                  </p>
                )}
                {live?.percent !== undefined && (
                  <div className="h-1 mt-2 rounded-full bg-border-light overflow-hidden">
                    <div className="h-full bg-primary-fill" style={{ width: `${live.percent}%` }} />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {failed && (
        <>
          <Refusal>
            {setupErrorText(
              job.error,
              t,
              serviceOf(
                job.steps.find((s) => s.status === "failed"),
                house,
              ),
            )}
          </Refusal>
          {detail && (
            <pre className="card mt-2 p-3 max-h-40 overflow-auto font-mono text-micro text-text-secondary whitespace-pre-wrap break-words">
              {detail}
            </pre>
          )}
          <p className="text-small text-text-secondary mt-3">{t(`connections.${what}.goesOn`)}</p>
          <button type="button" className={`${btnSecondary} mt-3`} onClick={() => void close()}>
            {t("common.close")}
          </button>
          {error && <Refusal>{error}</Refusal>}
        </>
      )}
      {job.status === "running" && (
        <p className="text-small text-text-secondary mt-3">{t("connections.setup.leave")}</p>
      )}
    </section>
  );
}

function StepIcon({ status }: { status: SetupStep["status"] }) {
  switch (status) {
    case "done":
      return <CircleCheck size={18} strokeWidth={1.5} className="text-success" />;
    case "failed":
      return <CircleX size={18} strokeWidth={1.5} className="text-error" />;
    case "running":
      return <Loader2 size={18} strokeWidth={1.5} className="text-primary animate-spin" />;
    case "pending":
      return <span className="block w-[18px] h-[18px] rounded-full border border-border" />;
  }
}
