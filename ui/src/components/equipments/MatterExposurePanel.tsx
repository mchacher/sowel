import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Loader2, Mic } from "lucide-react";
import { ApiError, setEquipmentMatter } from "../../api";
import type { TFunction } from "i18next";
import type { EquipmentWithDetails } from "../../types";
import { useMatter } from "../../store/useMatter";
import { ConfigRow } from "./ConfigRow";
import { InfoTooltip } from "../InfoTooltip";
import { Switch } from "../ui/Switch";
import { Refusal, btnPrimary, inputBadCls, inputCls, labelCls } from "../shared-access/ui";

/** The Matter limit for a node label, in UTF-8 bytes. */
const MAX_VOICE_NAME_BYTES = 32;

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Spec 236 — « Voice assistants (Matter) » row of the Configuration card: expose
 * the equipment to Alexa and the other Matter assistants, under an optional
 * voice name. Admin-only; the caller gates the mount. It stays visible while the
 * bridge is off, with a note and a link to the Matter page, and it is the one
 * setting an annex's (Solite) equipment keeps, since it belongs to Sowel.
 */
export function MatterExposurePanel({
  equipment,
  defaultOpen = false,
}: {
  equipment: EquipmentWithDetails;
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation();
  const status = useMatter((s) => s.status);
  const loaded = useMatter((s) => s.loaded);
  const exposures = useMatter((s) => s.exposures);
  const refresh = useMatter((s) => s.refresh);
  const refreshExposures = useMatter((s) => s.refreshExposures);
  const view = exposures.find((v) => v.equipmentId === equipment.id);

  // What the user is typing; null while nothing differs from the stored setting.
  const [draft, setDraft] = useState<{ exposed: boolean; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!loaded) void refresh();
  }, [loaded, refresh]);

  const stored = { exposed: view?.exposed ?? false, name: view?.voiceName ?? "" };
  const current = draft ?? stored;
  const trimmed = current.name.trim();
  const tooLong = byteLength(trimmed) > MAX_VOICE_NAME_BYTES;
  const shownRefusal = tooLong ? t("matter.exposure.tooLong") : refusal;
  const fallbackName = view?.effectiveName ?? equipment.name;

  const edit = (patch: Partial<{ exposed: boolean; name: string }>) => {
    setSaved(false);
    setRefusal(null);
    setDraft({ ...current, ...patch });
  };

  const save = async () => {
    if (tooLong) return;
    setSaving(true);
    setRefusal(null);
    try {
      await setEquipmentMatter(equipment.id, {
        exposed: current.exposed,
        voiceName: trimmed === "" ? null : trimmed,
      });
      await refreshExposures();
      setDraft(null);
      setSaved(true);
    } catch (err) {
      setRefusal(refusalText(err, t));
    } finally {
      setSaving(false);
    }
  };

  const summary = stored.exposed
    ? t("matter.exposure.summaryOn", { name: view?.effectiveName ?? equipment.name })
    : t("matter.exposure.summaryOff");

  return (
    <ConfigRow
      icon={Mic}
      title={t("matter.exposure.title")}
      summary={summary}
      defaultOpen={defaultOpen}
    >
      <div className="flex items-center gap-2">
        <Switch
          checked={current.exposed}
          disabled={saving}
          label={t("matter.exposure.switch")}
          onChange={(next) => edit({ exposed: next })}
        />
        <span className="text-small text-text">{t("matter.exposure.switch")}</span>
        <InfoTooltip help align="start" text={t("matter.exposure.help")} label={t("common.help")} />
      </div>

      {current.exposed && (
        <div className="mt-3 flex flex-col gap-1 max-w-sm">
          <label className={labelCls} htmlFor={`matter-name-${equipment.id}`}>
            {t("matter.exposure.nameLabel")}
          </label>
          <input
            id={`matter-name-${equipment.id}`}
            className={tooLong ? inputBadCls : inputCls}
            value={current.name}
            placeholder={equipment.name}
            autoComplete="off"
            disabled={saving}
            aria-invalid={tooLong}
            onChange={(e) => edit({ name: e.target.value })}
          />
          <p className="text-caption text-text-tertiary">
            {view?.truncated && trimmed === ""
              ? t("matter.exposure.truncated", { name: fallbackName })
              : t("matter.exposure.nameHint", { name: fallbackName })}
          </p>
        </div>
      )}

      {equipment.type === "gate" &&
        current.exposed &&
        (view?.warning === "gate_unconfirmed_voice" ? (
          <p className="mt-3 text-caption text-warning-ink bg-warning/10 rounded-sm px-2.5 py-1.5">
            {t("matter.exposure.gateWarning")}
          </p>
        ) : (
          <p className="mt-3 text-caption text-text-tertiary">
            {t("matter.exposure.gateConfirmed")}
          </p>
        ))}

      {shownRefusal && <Refusal>{shownRefusal}</Refusal>}

      {status && !status.enabled && (
        <p className="mt-3 text-caption text-warning-ink">
          {t("matter.exposure.bridgeOff")}{" "}
          <Link to="/matter" className="underline">
            {t("matter.exposure.bridgeOffLink")}
          </Link>
        </p>
      )}

      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          className={btnPrimary}
          disabled={saving || draft === null || tooLong}
          onClick={() => void save()}
        >
          {t("matter.exposure.save")}
        </button>
        {saving && <Loader2 size={12} className="animate-spin text-text-tertiary" />}
        {saved && !saving && (
          <span role="status" className="text-caption text-success">
            {t("matter.exposure.saved")}
          </span>
        )}
      </div>
    </ConfigRow>
  );
}

/** A refusal of the server, in words: the status says which, the message names the other equipment. */
function refusalText(err: unknown, t: TFunction) {
  if (err instanceof ApiError) {
    if (err.status === 400) return t("matter.exposure.tooLong");
    if (err.status === 409) {
      const other = /already used by "(.*)"$/.exec(err.message)?.[1];
      return other
        ? t("matter.exposure.taken", { name: other })
        : t("matter.exposure.takenUnknown");
    }
    if (err.status === 422) return t("matter.exposure.notEligible");
  }
  return t("common.error");
}
