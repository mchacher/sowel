import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Router } from "lucide-react";
import { getDiscoveredBoxes } from "../../api";
import type { DiscoveredBox } from "../../types";
import { labelCls } from "../shared-access/ui";

/** How often the open form reads the list again. */
export const DISCOVERY_POLL_MS = 3_000;

/**
 * Spec 230 (FR13) — the Solite boxes heard on the network, above the address
 * field of « Add an annex ». Picking one fills the address; the code and the
 * name stay to type. Nothing at all is shown while the list is empty (Sowel in
 * Docker's bridge network hears none): the address field always works.
 */
export function DiscoveredBoxes({
  selected,
  onPick,
}: {
  selected: string;
  onPick: (address: string) => void;
}) {
  const { t } = useTranslation();
  const [boxes, setBoxes] = useState<DiscoveredBox[]>([]);

  useEffect(() => {
    let alive = true;
    const read = () => {
      getDiscoveredBoxes()
        .then((list) => {
          if (alive) setBoxes(Array.isArray(list) ? list : []);
        })
        .catch(() => {
          // A failed read leaves the list as it was: the form works without it.
        });
    };
    read();
    const timer = setInterval(read, DISCOVERY_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (boxes.length === 0) return null;
  return (
    <div>
      <p className={labelCls}>{t("annexes.discovered.title")}</p>
      <ul className="flex flex-col gap-1.5">
        {boxes.map((box) => {
          const note = box.attached
            ? t("annexes.discovered.attachedHere")
            : box.boxAttached
              ? t("annexes.discovered.attachedElsewhere")
              : null;
          const isSelected = !note && selected.trim() === box.address;
          return (
            <li key={box.boxName}>
              <button
                type="button"
                disabled={note !== null}
                aria-pressed={isSelected}
                onClick={() => onPick(box.address)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-sm border transition-colors cursor-pointer disabled:cursor-default ${
                  isSelected
                    ? "border-primary bg-primary-light"
                    : "border-border hover:bg-border-light disabled:hover:bg-transparent"
                }`}
              >
                <Router
                  size={16}
                  strokeWidth={1.5}
                  className={`shrink-0 ${note ? "text-text-tertiary" : "text-text-secondary"}`}
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={`block text-small font-mono truncate ${note ? "text-text-tertiary" : "text-text"}`}
                  >
                    {box.boxName}
                  </span>
                  <span className="block text-caption text-text-tertiary font-mono truncate">
                    {box.address}
                    {box.version ? `, ${box.version}` : ""}
                  </span>
                </span>
                {note && <span className="text-caption text-text-tertiary shrink-0">{note}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
