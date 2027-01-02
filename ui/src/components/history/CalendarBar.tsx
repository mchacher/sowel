import { Rectangle, usePlotArea } from "recharts";
import { bucketIndexAt, type CalendarBucket } from "./calendar-buckets";

interface CalendarBarProps {
  /** Injected by Recharts: the bar's top and height on its value axis. */
  y?: number;
  height?: number;
  fill?: string;
  fillOpacity?: number | string;
  payload?: Record<string, number>;
  buckets: readonly CalendarBucket[];
  /** The bar's rank among the series drawn as bars, side by side in a bucket. */
  rank: number;
  count: number;
}

const MAX_BAR_WIDTH = 48;

/**
 * One bar of the Analyse chart, as wide as its bucket less a gap (spec 277).
 *
 * Recharts gives every bar of a time axis one width, from the two closest rows,
 * centred on the row: a thread when a curve has hundreds of points, over the
 * axis on the first row. The x axis runs over exactly the period, so the
 * bucket's own bounds give the place, inside the plot by construction.
 */
export function CalendarBar({
  y,
  height,
  fill,
  fillOpacity,
  payload,
  buckets,
  rank,
  count,
}: CalendarBarProps) {
  const plot = usePlotArea();
  const bucket = buckets[bucketIndexAt(buckets, payload?.time ?? NaN)];
  if (!plot || !bucket || typeof y !== "number" || !height) return null;

  const from = buckets[0].start;
  const scale = plot.width / (buckets[buckets.length - 1].end - from);
  const slot = (bucket.end - bucket.start) * scale;
  const gap = Math.min(Math.max(slot * 0.2, 1), slot / 2);
  const width = Math.min((slot - gap) / count, MAX_BAR_WIDTH);
  const left = plot.x + (bucket.start - from) * scale + (slot - width * count) / 2;
  return (
    <Rectangle
      className="calendar-bar"
      x={left + rank * width}
      y={y}
      width={width}
      height={height}
      radius={[2, 2, 0, 0]}
      fill={fill}
      fillOpacity={fillOpacity}
    />
  );
}
