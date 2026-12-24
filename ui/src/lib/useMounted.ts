import { useEffect, useRef, type RefObject } from "react";

/** Whether the form is still there: closing it while it waits is giving up. */
export function useMounted(): RefObject<boolean> {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
