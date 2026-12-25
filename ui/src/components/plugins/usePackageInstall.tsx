import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  installPlugin,
  CommunityPluginConfirmationRequiredError,
  PersonalPluginConfirmationRequiredError,
} from "../../api";
import type { PluginManifest } from "../../types";
import { CommunityConfirmModal } from "./CommunityConfirm";
import { PersonalConfirmModal, type PersonalConfirmInfo } from "./PersonalConfirm";

/**
 * Install one catalogue entry, with the confirmations its trust level asks for
 * (specs 089 and 136). `dialog` is to be rendered by the caller.
 */
export function usePackageInstall(
  manifest: PluginManifest,
  /** Gets the installed package's id: a personal one is only known afterwards. */
  onInstalled: (packageId: string) => void,
): { install: () => void; installing: boolean; error: string | null; dialog: ReactNode } {
  const { t } = useTranslation();
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [community, setCommunity] = useState<{ owner: string } | null>(null);
  const [personal, setPersonal] = useState<PersonalConfirmInfo | null>(null);

  const doInstall = async (confirmed: boolean, expectedSha256?: string) => {
    setInstalling(true);
    setError(null);
    try {
      const { manifest: installed } = await installPlugin(
        manifest.repo ?? manifest.id,
        confirmed,
        expectedSha256,
      );
      setCommunity(null);
      setPersonal(null);
      // The route sends no manifest for a registry recipe: its entry id is the id.
      onInstalled(installed?.id ?? manifest.id);
    } catch (err) {
      if (err instanceof CommunityPluginConfirmationRequiredError) {
        setCommunity({ owner: err.owner });
      } else if (err instanceof PersonalPluginConfirmationRequiredError) {
        // Spec 136: the server computed the tarball identity — show it.
        setPersonal({
          repo: err.repo,
          owner: err.owner,
          version: err.version,
          sha256: err.sha256,
        });
      } else {
        // A refused install (checksum mismatch, incompatible sowelVersion, an
        // unreachable release) was silent here too.
        setError(err instanceof Error ? err.message : t("plugins.actionFailed"));
      }
    } finally {
      setInstalling(false);
    }
  };

  const dialog = (
    <>
      {personal && (
        <PersonalConfirmModal
          info={personal}
          mode="install"
          busy={installing}
          onCancel={() => setPersonal(null)}
          onConfirm={() => void doInstall(true, personal.sha256)}
        />
      )}
      {community && (
        <CommunityConfirmModal
          owner={community.owner}
          busy={installing}
          onCancel={() => setCommunity(null)}
          onConfirm={() => void doInstall(true)}
        />
      )}
    </>
  );
  return { install: () => void doInstall(false), installing, error, dialog };
}
