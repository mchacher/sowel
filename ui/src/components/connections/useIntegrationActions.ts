import { useState } from "react";
import { useTranslation } from "react-i18next";
import { getPluginOAuthUrl } from "../../api";
import type { Entry } from "./catalog";
import { reloadHouse } from "./house-store";
import { refusalText } from "./texts";

/** Runs one action on an integration at a time, and keeps why the last was refused. */
export function useIntegrationActions(id: string, entries: Entry[]) {
  const { t } = useTranslation();
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (name: string, call: () => Promise<unknown>) => {
    setRunning(name);
    setError(null);
    try {
      await call();
    } catch (err) {
      setError(refusalText(err, entries, t));
    }
    await reloadHouse();
    setRunning(null);
  };
  /** Signs in on the maker's site, which comes back to the page of the integration. */
  const signIn = () =>
    act("signIn", async () => {
      const { url } = await getPluginOAuthUrl(id);
      window.location.assign(url);
    });
  return { running, error, act, signIn, clearError: () => setError(null) };
}
