import "../../i18n/equipment";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Bell, BellOff } from "lucide-react";
import { getPushSubscriptions, updateEquipment } from "../../api";
import { apiErrorText } from "../../lib/api-error";
import type { CameraNotify as Setting, DetectionKind } from "../../types";
import { Switch } from "../ui/Switch";
import { choiceOff, choiceOn } from "../ui/buttons";

const DELAYS_MIN = [1, 5, 15, 60];

/** The line itself, also asked when a camera is added. */
export function NotifySwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation();
  const Icon = on ? Bell : BellOff;
  return (
    <div className="flex items-center gap-3 min-h-10 sm:min-h-8 text-small text-text-secondary">
      <Switch checked={on} onChange={onChange} label={t("cameras.notify.label")} />
      <span className="inline-flex items-center gap-1.5">
        <Icon size={14} strokeWidth={1.5} />
        {t("cameras.notify.label")}
      </span>
    </div>
  );
}

/** Spec 251: what this camera sees that the phones of the house are told of. */
export function CameraNotify({
  equipmentId,
  setting,
  kinds,
  onUpdated,
}: {
  equipmentId: string;
  setting: Setting | null | undefined;
  /** What this camera can tell apart. */
  kinds: DetectionKind[];
  onUpdated?: () => void;
}) {
  const { t } = useTranslation();
  // What was asked, shown until the page is read again with it.
  const [asked, setAsked] = useState<{ value: Setting | null; from: typeof setting } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noDevice, setNoDevice] = useState(false);
  const current = (asked && asked.from === setting ? asked.value : setting) ?? null;
  const on = current !== null;

  useEffect(() => {
    if (!on) return;
    let left = false;
    getPushSubscriptions().then(
      (list) => !left && setNoDevice(list.length === 0),
      () => {},
    );
    return () => {
      left = true;
    };
  }, [on]);

  const save = async (value: Setting | null) => {
    setError(null);
    setAsked({ value, from: setting });
    try {
      await updateEquipment(equipmentId, { cameraNotify: value });
      onUpdated?.();
    } catch (err) {
      setAsked(null);
      setError(apiErrorText(err, t));
    }
  };

  return (
    <div className="border-t border-border-light pt-4 space-y-3">
      <NotifySwitch
        on={on}
        onChange={(next) => void save(next ? { kinds, throttleMs: DELAYS_MIN[1] * 60_000 } : null)}
      />
      {current && kinds.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {kinds.map((kind) => {
            const chosen = current.kinds.includes(kind);
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={chosen}
                onClick={() => {
                  const next = kinds.filter((k) =>
                    k === kind ? !chosen : current.kinds.includes(k),
                  );
                  // Nothing left to tell of: that is off.
                  void save(next.length > 0 ? { ...current, kinds: next } : null);
                }}
                className={`min-h-10 sm:min-h-8 px-3 rounded-sm text-small font-medium cursor-pointer ${
                  chosen ? choiceOn : choiceOff
                }`}
              >
                {t(`cameras.notify.kind.${kind}`)}
              </button>
            );
          })}
        </div>
      )}
      {current && (
        <label className="flex flex-wrap items-center gap-3 text-small text-text-secondary">
          {t(kinds.length > 1 ? "cameras.notify.delayByKind" : "cameras.notify.delay")}
          <select
            value={current.throttleMs / 60_000}
            onChange={(e) => void save({ ...current, throttleMs: Number(e.target.value) * 60_000 })}
            className="bg-bg border border-border rounded-sm px-2 py-1.5 text-text"
          >
            {[...new Set([...DELAYS_MIN, current.throttleMs / 60_000])]
              .sort((a, b) => a - b)
              .map((count) => (
                <option key={count} value={count}>
                  {t("cameras.notify.minutes", { count })}
                </option>
              ))}
          </select>
        </label>
      )}
      {on && noDevice && (
        <p className="text-caption text-warning-ink">
          {t("cameras.notify.noDevice")}{" "}
          <Link to="/settings" className="underline">
            {t("cameras.notify.openAccount")}
          </Link>
        </p>
      )}
      {error && (
        <p role="alert" className="text-small text-error">
          {error}
        </p>
      )}
    </div>
  );
}
