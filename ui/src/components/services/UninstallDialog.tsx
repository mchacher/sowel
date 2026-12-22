import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ServiceInstanceView } from "../../types";
import { uninstallService } from "../../api";
import { useServices } from "../../store/useServices";
import { serviceErrorText } from "../../lib/service-text";
import { btnDanger, btnSecondary, Dialog, Refusal } from "../shared-access/ui";
import { TextField } from "./ServiceForm";
import { RadioRow } from "./ServicePanel";

/** Spec 238 (FR13) — the data stays unless asked, and typed when it is precious. */
export function UninstallDialog({
  instance,
  onClose,
}: {
  instance: ServiceInstanceView;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const instances = useServices((s) => s.instances);
  const [deleteData, setDeleteData] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const users = instances.filter((i) => instance.usedBy.includes(i.id)).map((i) => i.name);
  const title = t("services.uninstall.title", { name: instance.name });

  if (users.length > 0) {
    return (
      <Dialog title={title} onClose={onClose}>
        <p className="text-small text-text-secondary">
          {t("services.uninstall.used", { name: instance.name, users: users.join(", ") })}
        </p>
        <div className="flex justify-end mt-4">
          <button type="button" className={btnSecondary} onClick={onClose}>
            {t("common.close")}
          </button>
        </div>
      </Dialog>
    );
  }

  const mustType = deleteData && instance.preciousData;
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const view = await uninstallService(instance.id, {
        deleteData,
        ...(mustType ? { confirmName: typed } : {}),
      });
      useServices.getState().upsert(view);
      onClose();
    } catch (err) {
      setError(serviceErrorText(err, t));
      setBusy(false);
    }
  };
  const precious = instance.preciousData ? "precious" : "plain";
  return (
    <Dialog title={title} onClose={onClose}>
      <p className="text-small text-text-secondary mb-2">
        {t(instance.plugins.length > 0 ? "services.uninstall.wired" : "services.uninstall.stops")}
      </p>
      <RadioRow
        name="uninstall-data"
        label={t("services.uninstall.keep")}
        text={t(`services.uninstall.keepText.${precious}`)}
        checked={!deleteData}
        onChange={() => setDeleteData(false)}
      />
      <RadioRow
        name="uninstall-data"
        label={t("services.uninstall.delete")}
        text={t(`services.uninstall.deleteText.${precious}`)}
        checked={deleteData}
        onChange={() => setDeleteData(true)}
      />
      {mustType && (
        <div className="mt-2">
          <TextField
            id="uninstall-name"
            label={t("services.uninstall.type", { name: instance.name })}
            value={typed}
            onChange={setTyped}
          />
        </div>
      )}
      {error && <Refusal>{error}</Refusal>}
      <div className="flex justify-end gap-2 mt-4">
        <button type="button" className={btnSecondary} onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className={btnDanger}
          disabled={busy || (mustType && typed !== instance.name)}
          onClick={() => void submit()}
        >
          {t(deleteData ? "services.uninstall.submitAll" : "services.uninstall.submit")}
        </button>
      </div>
    </Dialog>
  );
}
