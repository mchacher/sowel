import { useCallback, useEffect, useState } from "react";
import { getSettings, updateSettings } from "../../api";

/** Where a device of the house finds this machine. */
const SETTING = "system.lan_address";

/** An address of a home network: 10/8, 172.16/12 or 192.168/16. */
export function isPrivateIPv4(host: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  const parts = host.split(".").map(Number);
  if (parts.some((n) => n > 255)) return false;
  const [a, b] = parts;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * The one kept in the settings, else the browser's when it is one of the home
 * network, else null: a public name would send the devices to the Internet.
 */
export function useLanAddress(): {
  address: string | null;
  loaded: boolean;
  save: (address: string) => Promise<void>;
} {
  const [address, setAddress] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let stop = false;
    const here = isPrivateIPv4(window.location.hostname) ? window.location.hostname : null;
    void getSettings()
      .then((s) => s[SETTING] || here)
      .catch(() => here)
      .then((found) => {
        if (stop) return;
        setAddress(found);
        setLoaded(true);
      });
    return () => {
      stop = true;
    };
  }, []);
  const save = useCallback(async (next: string) => {
    await updateSettings({ [SETTING]: next });
    setAddress(next);
  }, []);
  return { address, loaded, save };
}
