import { useEffect, useState } from "react";

/** Longer than a minute: a camera read by polling only answers with the next poll. */
export const CONFIRM_TIMEOUT_MS = 70_000;
/** Turned back while waiting: the first order may still show up before the second. */
export const SETTLE_MS = 5_000;

export interface CameraMonitoring {
  /** What the switch shows: the state asked while waiting, else the one reported. */
  on: boolean;
  /** False when the camera does not report its monitoring. */
  known: boolean;
  /** An order was sent and the camera has not reported its result yet. */
  pending: boolean;
  /** The camera never reported the state asked. */
  unconfirmed: boolean;
  toggle: (on: boolean) => void;
}

/**
 * A camera's monitoring as a person sees it (spec 248, FR11): the switch moves
 * at once, then waits for the camera to report the state asked. `order` rejects
 * when the order fails, and says why itself.
 */
export function useCameraMonitoring(
  /** As the camera reports it: anything but a boolean is « unknown ». */
  reported: unknown,
  order: (on: boolean) => Promise<void>,
): CameraMonitoring {
  const [sent, setOrder] = useState<{ on: boolean; known: boolean } | null>(null);
  const [settling, setSettling] = useState(false);
  const [sending, setSending] = useState(false);
  const [missed, setMissed] = useState<boolean | null>(null);
  const known = typeof reported === "boolean";

  const asked = sent?.on ?? null;

  // Reported: from here on the camera's own word counts, whoever changes it.
  // The same once a camera that said nothing starts reporting.
  if (sent && !sending && !settling && (sent.known !== known || asked === reported)) {
    setOrder(null);
  }
  if (missed !== null && missed === reported) setMissed(null);

  const waiting = known && !sending && asked !== null && (settling || asked !== reported);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setMissed(asked);
      setOrder(null);
    }, CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [waiting, asked]);
  useEffect(() => {
    if (!settling || sending) return;
    const timer = setTimeout(() => setSettling(false), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settling, sending]);

  const toggle = async (on: boolean) => {
    if (sending) return;
    const before = sent;
    setMissed(null);
    setSettling(waiting && on === reported);
    setOrder({ on, known });
    setSending(true);
    try {
      await order(on);
    } catch {
      setSettling(false);
      setOrder(known ? null : before);
    } finally {
      setSending(false);
    }
  };

  return {
    on: asked ?? (known && reported),
    known,
    pending: sending || waiting,
    unconfirmed: missed !== null,
    toggle: (on) => void toggle(on),
  };
}
