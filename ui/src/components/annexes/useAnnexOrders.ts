import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ApiError } from "../../api/client";
import { apiErrorText } from "../../lib/api-error";
import { useAnnexes } from "../../store/useAnnexes";

/** How long a failed order's reason stays on the card. */
export const ORDER_NOTE_MS = 6_000;

/**
 * Spec 230 (FR11) — why an order on an annex's equipment failed, in words. The
 * server words it in English (it also reaches the logs): `Annex unreachable`
 * when nothing reached the box, `Annex busy: the order was not sent`, or the
 * box's own refusal, shown as the box gave it.
 */
export function annexOrderErrorText(err: unknown, t: TFunction): string {
  if (!(err instanceof ApiError) || !err.fromServer) return apiErrorText(err, t);
  switch (err.message) {
    case "Annex unreachable":
      return t("annexes.order.unreachable");
    case "Annex busy: the order was not sent":
      return t("annexes.order.notSent");
    case "Safe mode: the engine is stopped":
      return t("annexes.order.safeMode");
    case "No answer from the annex: the order may still be carried out":
      return t("annexes.order.noAnswer");
    default:
      // The box's own refusals come back as a 502; any other status is Sowel's.
      return err.status === 502 && err.message
        ? t("annexes.order.refused", { reason: err.message })
        : apiErrorText(err, t);
  }
}

type Exec = (alias: string, value: unknown) => Promise<void>;

/**
 * Spec 230 — what an annex's equipment card says beside its controls: why the
 * last order failed (for a few seconds), else that its annex is unreachable or
 * detached (or still connecting). `failure` is the first alone (a page that shows the annex's status
 * already). `down` is true while the annex's link is lost: its orders fail at
 * once. For any other equipment, nothing changes: `exec` is the one given.
 */
export function useAnnexOrders(
  equipment: { id: string; annexId?: string },
  exec: Exec,
): { exec: Exec; note: string | null; failure: string | null; down: boolean } {
  const { t } = useTranslation();
  const annexId = equipment.annexId;
  const annex = useAnnexes((s) => (annexId ? s.annexes.find((a) => a.id === annexId) : undefined));
  const loaded = useAnnexes((s) => s.loaded);
  const refresh = useAnnexes((s) => s.refresh);
  const [failure, setFailure] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (annexId && !loaded) void refresh();
  }, [annexId, loaded, refresh]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const wrapped = useCallback<Exec>(
    async (alias, value) => {
      // Before, not after: a press may send several orders (spec 266), and the
      // one that worked must not hide why another failed.
      setFailure(null);
      try {
        await exec(alias, value);
      } catch (err) {
        if (timer.current) clearTimeout(timer.current);
        setFailure(annexOrderErrorText(err, t));
        timer.current = setTimeout(() => setFailure(null), ORDER_NOTE_MS);
        // The control keeps its own reaction to a failed order.
        throw err;
      }
    },
    [exec, t],
  );

  if (!annexId) return { exec, note: null, failure: null, down: false };
  // Orders fail at once unless the link is connected (connecting included).
  const down = annex !== undefined && annex.status !== "connected";
  const downText = down
    ? t(annex.status === "detached" ? "annexes.order.detached" : "annexes.order.unreachable")
    : null;
  return { exec: wrapped, note: failure ?? downText, failure, down };
}
