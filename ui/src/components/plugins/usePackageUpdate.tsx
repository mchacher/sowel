import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useUpdates } from "../../store/useUpdates";
import { updatePlugin, PersonalPluginConfirmationRequiredError } from "../../api";
import { PersonalConfirmModal, type PersonalConfirmInfo } from "./PersonalConfirm";

/**
 * Update one installed package. A personal one asks for its new fingerprint
 * (spec 136); every other refusal is reported through `onError`,
 * which gets null when an attempt starts, and kept in `error`.
 */
export function usePackageUpdate(
  packageId: string,
  {
    onUpdated,
    onError = () => {},
  }: { onUpdated: () => void; onError?: (message: string | null) => void },
): { update: () => Promise<void>; updating: boolean; error: string | null; dialog: ReactNode } {
  const { t } = useTranslation();
  const state = useUpdates((s) => s.items[packageId]);
  const keep = useUpdates((s) => s.set);
  const updating = state === "busy";
  const [personal, setPersonal] = useState<PersonalConfirmInfo | null>(null);

  const doUpdate = async (opts: { confirmed?: boolean; expectedSha256?: string } = {}) => {
    keep(packageId, "busy");
    onError(null);
    try {
      await updatePlugin(packageId, opts);
      setPersonal(null);
      // Small delay to let the plugin restart before refreshing
      await new Promise((r) => setTimeout(r, 1500));
      keep(packageId, null);
      onUpdated();
    } catch (err) {
      // Spec 136: personal package — the server asks for TOFU re-confirmation.
      if (err instanceof PersonalPluginConfirmationRequiredError) {
        keep(packageId, null);
        setPersonal({
          repo: err.repo,
          owner: err.owner,
          version: err.version,
          sha256: err.sha256,
        });
      } else {
        // Everything else used to be dropped right here, which is how a
        // renamed personal source ("Personal source ... has been removed")
        // became a button that spins and then does nothing at all.
        const error = err instanceof Error ? err.message : t("plugins.actionFailed");
        keep(packageId, { error });
        onError(error);
      }
    }
  };

  const dialog = personal && (
    <PersonalConfirmModal
      info={personal}
      mode="update"
      busy={updating}
      onCancel={() => setPersonal(null)}
      onConfirm={() => void doUpdate({ confirmed: true, expectedSha256: personal.sha256 })}
    />
  );
  return {
    update: () => doUpdate(),
    updating,
    error: typeof state === "object" ? state.error : null,
    dialog,
  };
}
