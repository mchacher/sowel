import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  CURVE_RULE,
  GROUP_COLOR,
  liveValueOf,
  stepValueAt,
  valueAtCursor,
  windowExtremes,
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
  /** The window shown, for the lowest and highest values. */
  from: number;
  end: number;
}

export function RoomHistoryTiles(props: RoomHistoryTilesProps) {
  const { groups, highlight, cursor, live, zoneData, compact, from, end } = props;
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
        const ex =
          g.aggregate.kind === "line" ? windowExtremes(g.aggregate.points, from, end) : null;
        let sub = "";
        if (g.key === "temp" && g.aggregate.kind === "line" && g.aggregate.overlay?.length) {
          const sp = stepValueAt(g.aggregate.overlay, cursor);
          if (sp !== null) sub = t("roomHistory.setpoint", { value: formatGroupValue("temp", sp) });
        } else if (g.aggregate.kind !== "band" && g.detail.length > 1) {
          // Said by the group's rule: power adds up, CO₂ keeps the worst.
          const rule = CURVE_RULE[g.key] ?? "mean";
          sub = t(`roomHistory.${rule}Of`, { count: g.detail.length });
        }
        return (
          <div key={g.key} className="card px-2.5 py-2 min-w-0 flex flex-col gap-0.5">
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
            {!dense && sub && <div className="text-caption text-text-tertiary truncate">{sub}</div>}
            {!dense && ex && (
              // The window's lowest and highest values, the same as the plot's.
              <div className="flex items-center gap-2 text-caption text-text-secondary tabular-nums whitespace-nowrap">
                <span className="inline-flex items-center gap-0.5">
                  <ArrowDown size={12} strokeWidth={1.5} aria-hidden="true" />
                  <span className="sr-only">{t("roomHistory.lowest")} </span>
                  {formatGroupValue(g.key, ex.min[1], true)}
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <ArrowUp size={12} strokeWidth={1.5} aria-hidden="true" />
                  <span className="sr-only">{t("roomHistory.highest")} </span>
                  {formatGroupValue(g.key, ex.max[1], true)}
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
