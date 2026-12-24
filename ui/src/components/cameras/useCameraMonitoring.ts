import { useEffect, useState } from "react";

/** Longer than a camera needs, shorter than anyone waits before pressing again. */
export const CONFIRM_TIMEOUT_MS = 20_000;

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
  const [asked, setAsked] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);
  const [missed, setMissed] = useState<boolean | null>(null);
  const known = typeof reported === "boolean";

  // Reported: from here on the camera's own word counts, whoever changes it.
  if (!sending && known && asked === reported) setAsked(null);
  if (missed !== null && missed === reported) setMissed(null);

  const waiting = known && !sending && asked !== null && asked !== reported;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setMissed(asked);
      setAsked(null);
    }, CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [waiting, asked]);

  const toggle = async (on: boolean) => {
    if (sending) return;
    const before = asked;
    setMissed(null);
    setAsked(on);
    setSending(true);
    try {
      await order(on);
    } catch {
      setAsked(known ? null : before);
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
