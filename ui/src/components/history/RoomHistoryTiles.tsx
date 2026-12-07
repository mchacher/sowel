import { useTranslation } from "react-i18next";
import {
  GROUP_COLOR,
  liveValueOf,
  stepValueAt,
  valueAtCursor,
  type CursorValue,
  type GroupKey,
  type LaneGroup,
} from "./room-lanes";
import { cursorWord, formatGroupValue } from "./room-format";
import type { ZoneAggregatedData } from "../../types";

/**
 * Spec 232 — the readout of the room history page: one tile per group, its
 * value at the cursor. While the cursor sits on now, a group the zone has a
 * live value for shows that value, the one its pill shows.
 */
interface RoomHistoryTilesProps {
  groups: LaneGroup[];
  highlight: GroupKey | null;
  cursor: number;
  /** The cursor is on now, on the current window. */
  live: boolean;
  zoneData: ZoneAggregatedData | undefined;
  /** Phones: 2 or 3 columns; 3 columns drop the sub-line. */
  compact: boolean;
}

export function RoomHistoryTiles(props: RoomHistoryTilesProps) {
  const { groups, highlight, cursor, live, zoneData, compact } = props;
  const { t } = useTranslation();
  const cols = compact ? (groups.length > 3 ? 3 : 2) : Math.max(groups.length, 4);
  const dense = compact && groups.length > 3;
  const ordered = highlight
    ? [...groups].sort((a, b) => Number(b.key === highlight) - Number(a.key === highlight))
    : groups;

  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {ordered.map((g) => {
        const fromLive = live ? liveValueOf(g.key, zoneData) : null;
        const v: CursorValue = fromLive ?? valueAtCursor(g.aggregate, cursor);
        const hi = g.key === highlight;
        let sub = "";
        if (g.key === "temp" && g.aggregate.kind === "line" && g.aggregate.overlay?.length) {
          const sp = stepValueAt(g.aggregate.overlay, cursor);
          if (sp !== null) sub = t("roomHistory.setpoint", { value: formatGroupValue("temp", sp) });
        } else if (g.aggregate.kind !== "band" && g.detail.length > 1) {
          sub = t("roomHistory.meanOf", { count: g.detail.length });
        }
        return (
          <div
            key={g.key}
            // The card's own shadow would replace the highlight ring: a plain tile there.
            className={`px-2.5 py-2 min-w-0 flex flex-col gap-0.5 ${
              hi ? "rounded-md bg-primary-light ring-1 ring-inset ring-primary" : "card"
            }`}
          >
            <div className="flex items-center gap-1.5 text-caption text-text-secondary whitespace-nowrap">
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-sm flex-shrink-0"
                style={{ background: GROUP_COLOR[g.key] }}
              />
              <span className="truncate">{t(`roomHistory.group.${g.key}`)}</span>
            </div>
            <div className="text-lead font-semibold text-text tabular-nums truncate">
              {cursorWord(t, g.key, v)}
            </div>
            {!dense && (
              <div className="text-caption text-text-tertiary truncate min-h-4">{sub}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
