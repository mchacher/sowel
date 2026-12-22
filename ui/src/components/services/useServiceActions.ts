import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ServiceInstanceView } from "../../types";
import { actOnService, openServiceUiSession } from "../../api";
import { useServices } from "../../store/useServices";
import { serviceErrorText } from "../../lib/service-text";

/** Runs one action on a service at a time, and keeps why the last was refused. */
export function useServiceActions(instanceId: string) {
  const { t } = useTranslation();
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (name: string, work: () => Promise<ServiceInstanceView | void>) => {
    setRunning(name);
    setError(null);
    try {
      const view = await work();
      if (view) useServices.getState().upsert(view);
      return true;
    } catch (err) {
      setError(serviceErrorText(err, t));
      return false;
    } finally {
      setRunning(null);
    }
  };

  return {
    running,
    error,
    run,
    act: (action: "start" | "stop" | "restart") =>
      run(action, () => actOnService(instanceId, action)),
    openUi: () => {
      // Opened in the click itself: a browser blocks a tab opened after a wait.
      const tab = window.open("", "_blank");
      if (tab) tab.opener = null;
      return run("open", async () => {
        try {
          const { path } = await openServiceUiSession(instanceId);
          if (tab) tab.location.replace(path);
          else window.location.assign(path);
        } catch (err) {
          tab?.close();
          throw err;
        }
      });
    },
  };
}
