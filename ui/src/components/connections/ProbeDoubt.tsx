import { useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ProbeResult } from "../../types";
import { useShown } from "../../lib/show-problem";
import { btnSecondary } from "../shared-access/ui";
import { Notice } from "../services/ServiceBits";
import { capabilityName } from "./texts";
import type { House } from "./needs";

/**
 * Why an address typed by hand does not convince Sowel. It can be saved all the
 * same when the machine may be off, never when it is not an address.
 */
export function ProbeDoubt({
  capability,
  result,
  house,
  inset,
  onInsist,
}: {
  capability: string;
  result: ProbeResult;
  house: House;
  inset?: boolean;
  onInsist: () => void;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  useShown(box);
  const malformed = result === "malformed";
  const example = house.capabilities[capability]?.fields?.find(
    (f) => !f.secret && f.placeholder,
  )?.placeholder;
  return (
    <div ref={box} tabIndex={-1} className="outline-none">
      <Notice
        inset={inset}
        kind="warn"
        title={t(`connections.probe.${result}`, { name: capabilityName(capability, house) })}
        actions={
          malformed ? undefined : (
            <button type="button" className={btnSecondary} onClick={onInsist}>
              {t("connections.probe.insist")}
            </button>
          )
        }
      >
        {malformed
          ? example && t("connections.probe.example", { example })
          : t(result === "refused" ? "connections.probe.hintRefused" : "connections.probe.hint")}
      </Notice>
    </div>
  );
}
