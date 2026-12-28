import { Component, Suspense, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

interface Props {
  /** The plain icon shown when the drawing cannot be fetched. */
  failed: LucideIcon;
  children?: ReactNode;
}

/**
 * A widget drawing fetched on demand (spec 260). While it loads, an empty
 * drawing of the same size holds its place, so the tile does not jump; when it
 * cannot be fetched, a plain icon stands in and the rest of the tile lives on.
 */
export class LazyDrawing extends Component<Props, { hasFailed: boolean }> {
  state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  render() {
    const { failed: Failed, children } = this.props;
    if (this.state.hasFailed) return <Failed size={120} strokeWidth={1} className="text-illu" />;
    return (
      <Suspense
        fallback={
          <svg
            width="120"
            height="120"
            viewBox="0 0 56 56"
            aria-hidden="true"
            data-part="loading"
          />
        }
      >
        {children}
      </Suspense>
    );
  }
}
