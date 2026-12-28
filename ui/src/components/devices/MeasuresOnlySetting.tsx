import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { apiErrorText } from "../../lib/api-error";
import { useDevices } from "../../store/useDevices";
import { Dialog, Refusal } from "../shared-access/ui";
import { Switch } from "../ui/Switch";
import { btnDangerFill, btnSecondary } from "../ui/buttons";

type User = { id: string; name: string };

/** Spec 263 — use the readings of a device, never its commands. */
export function MeasuresOnlySetting({ deviceId, on }: { deviceId: string; on: boolean }) {
  const { t } = useTranslation();
  const setMeasuresOnly = useDevices((s) => s.setMeasuresOnly);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The equipments that use its commands, while the removal is asked. */
  const [users, setUsers] = useState<User[] | null>(null);

  const save = async (next: boolean, removeOrderBindings?: boolean) => {
    setSaving(true);
    setError(null);
    try {
      await setMeasuresOnly(deviceId, next, removeOrderBindings);
      setUsers(null);
    } catch (err) {
      const using = err instanceof ApiError && err.status === 409 ? err.body.equipments : null;
      if (Array.isArray(using)) setUsers(using as User[]);
      else setError(apiErrorText(err, t));
    }
    setSaving(false);
  };

  return (
    <section className="card p-4 mb-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-body font-medium text-text">{t("devices.measuresOnly.label")}</p>
          <p className="text-small text-text-secondary">{t("devices.measuresOnly.hint")}</p>
          {on && (
            <p className="text-small text-text-secondary">{t("devices.measuresOnly.hintOff")}</p>
          )}
        </div>
        <Switch
          checked={on}
          disabled={saving}
          label={t("devices.measuresOnly.label")}
          onChange={(next) => void save(next)}
        />
      </div>
      {error && !users && <Refusal>{error}</Refusal>}
      {users && (
        <Dialog title={t("devices.measuresOnly.confirmTitle")} onClose={() => setUsers(null)}>
          <p className="text-body text-text-secondary">{t("devices.measuresOnly.confirmText")}</p>
          <ul className="list-disc pl-5 my-3 text-body text-text">
            {users.map((u) => (
              <li key={u.id}>{u.name}</li>
            ))}
          </ul>
          {error && <Refusal>{error}</Refusal>}
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" className={btnSecondary} onClick={() => setUsers(null)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className={btnDangerFill}
              disabled={saving}
              onClick={() => void save(true, true)}
            >
              {t("devices.measuresOnly.confirm")}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
