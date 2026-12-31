/**
 * FlowDiagram: the three-node power-routing diagram (spec 157), and its
 * four-node form when a home battery joins it (spec 258).
 *
 * Extracted from Energy · Live (spec 148), where it was inlined, so a second
 * surface can reuse it instead of cloning its geometry: the UPS panel
 * (spec 156) maps onto the very same shape — two sources, one load, and a path
 * that switches.
 *
 *        ┌─────────┐
 *        │  focal  │        Energy · Live : Maison / Réseau / Production
 *        └────┬────┘        UPS           : Équipements / Secteur / Batterie
 *     ┌───────┴───────┐
 * ┌───┴───┐       ┌───┴───┐
 * │ left  │╌╌╌╌╌╌╌│ right │   the bottom edge is the two sources exchanging:
 * └───────┘       └───────┘   solar export one way, battery charge the other.
 *
 * Four nodes, only when one sits in the `bottom` slot (Live with a battery):
 * it goes in the middle, under the focal node, and joins the three others by
 * straight lines; the bottom edge passes below it.
 *
 * What the diagram owns: the headline above it, the viewBox, the node slots,
 * the routes (a skeleton at rest; a ribbon of one constant width, its wave
 * moving at a speed that follows the power, and its arrowhead when active) and the share bars under the values.
 * What the caller owns: which edges carry energy, in which direction, how
 * many watts, with what colours, and every formatted figure.
 */

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import {
  FLOW_FLOOR_W,
  SLOT_BAR,
  SLOT_BAR_WIDE,
  SLOT_ICON_ROW,
  SLOT_LABEL,
  SLOT_VALUE,
  WAVE_PERIOD,
  headSize,
  RIBBON_WIDTH,
  flowLayout,
  waveDashes,
  waveRate,
  type FlowDiagramProps,
  type FlowHeadline,
  type FlowLayout,
  type FlowLinkSpec,
  type FlowNodeSpec,
  type FlowShareBar,
  type FlowSide,
} from "./flow-geometry";

/** A route carrying power, as drawn: under the floor it is skeleton only. */
function isLit(l: FlowLinkSpec): boolean {
  return l.active && !(l.powerW !== undefined && Math.abs(l.powerW) < FLOW_FLOOR_W);
}

/**
 * The arrowhead where a ribbon enters its node (spec 197, FR-E4.3): a solid
 * head sized on the ribbon, its tip on the node's edge, on a pad in the
 * card's colour that swallows the ribbon's end and its wave. Never a mark in
 * the middle of a route. Part of the node, so it follows the node's real
 * edge at every size.
 */
function Head({ link, side }: { link: FlowLinkSpec; side: FlowSide }) {
  // Two sizes, switched by the diagram's container query like the ribbon.
  return (
    <>
      <HeadShape link={link} side={side} width={RIBBON_WIDTH.narrow} size="narrow" />
      <HeadShape link={link} side={side} width={RIBBON_WIDTH.wide} size="wide" />
    </>
  );
}

function HeadShape({
  link,
  side,
  width,
  size,
}: {
  link: FlowLinkSpec;
  side: FlowSide;
  width: number;
  size: "narrow" | "wide";
}) {
  const { base, length } = headSize(width);
  const place =
    side === "left"
      ? "right-full top-1/2 -translate-y-1/2"
      : side === "right"
        ? "left-full top-1/2 -translate-y-1/2"
        : "top-full left-1/2 -translate-x-1/2";
  const vertical = side === "bottom";
  const [w, h] = vertical ? [base, length] : [length, base];
  const points =
    side === "left"
      ? `0,0 ${length},${base / 2} 0,${base}`
      : side === "right"
        ? `${length},0 0,${base / 2} ${length},${base}`
        : `0,${length} ${base / 2},0 ${base},${length}`;
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className={`absolute pointer-events-none ${place} ${size === "narrow" ? "block @lg:hidden" : "hidden @lg:block"}`}
      data-testid="flow-end-cap"
      data-edge={link.edge}
      data-size={size}
    >
      <rect width={w} height={h} fill="var(--color-surface)" />
      <polygon points={points} fill={link.color} />
    </svg>
  );
}

/**
 * Spec 197 (FR-E7) — the share bar under a node's value: 6 px, segmented in
 * route order and route colours, their percentages under it.
 * A level (one part under 1) shows the track for the rest and no figure, the
 * value above already says it. Decoration to a screen reader: the diagram's
 * sentence carries the shares.
 */
function ShareBar({ bar, slot }: { bar: FlowShareBar; slot: FlowNodeSpec["slot"] }) {
  // A level keeps its track even at 0 % (a UPS battery run flat); a split
  // drops its empty parts.
  const level = bar.parts.length === 1 && bar.parts[0].share < 0.999;
  const parts = level ? bar.parts : bar.parts.filter((p) => p.share > 0);
  if (parts.length === 0) return null;
  const first = parts[0];
  const last = parts[parts.length - 1];
  return (
    <div
      className={`${(parts.length > 2 ? SLOT_BAR_WIDE : SLOT_BAR)[slot]} mt-1`}
      aria-hidden="true"
      data-testid="flow-share-bar"
    >
      <div className="flex gap-0.5 h-1.5 rounded-full overflow-hidden bg-(--n-100)">
        {parts.map((p, i) => (
          <span
            key={i}
            className="h-full rounded-full"
            data-share={p.share}
            style={
              level
                ? {
                    width: `${Math.round(Math.max(0, p.share) * 1000) / 10}%`,
                    background: p.color,
                  }
                : { flex: `${p.share} 1 0`, background: p.color }
            }
          />
        ))}
      </div>
      {parts.length > 1 && (first.label || last.label) && (
        <div className="flex justify-between mt-0.5 text-micro font-medium text-text-secondary tabular-nums leading-tight">
          {parts.map((p, i) => (
            <span key={i}>{p.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * One node, built around its icon: the icon's centre sits on the slot's
 * anchor, where the routes meet it; the label hangs above, the value, its
 * sub-line and the share bar below. Each part is a box in the card's colour,
 * so the routes passing under the node are masked, and the arrowheads sit on
 * the boxes' real edges. The node's colour is on the icon only; the figures
 * are in ink (#1126).
 */
function FlowNode({
  node,
  incoming,
  layout,
}: {
  node: FlowNodeSpec;
  incoming: FlowLinkSpec[];
  layout: FlowLayout;
}) {
  const anchor = layout.anchor[node.slot];
  if (!anchor) return null;
  const dim = node.dimmed ? "opacity-40" : "";
  // A level stays in full ink: the block under the icon then dims part by part.
  const [blockDim, partDim] = node.level ? ["", dim && ` ${dim}`] : [dim, ""];
  const headAt = (side: FlowSide) =>
    incoming
      .filter((l) => layout.target[l.edge]?.side === side)
      .map((l) => <Head key={l.edge} link={l} side={side} />);
  return (
    <div
      className="absolute z-10 -translate-x-1/2 -translate-y-1/2"
      style={{ left: `${anchor.left}%`, top: `${anchor.top}%` }}
      data-slot={node.slot}
    >
      <div className="absolute bottom-full left-1/2 -translate-x-1/2 w-max bg-surface pb-1 px-1">
        <div
          className={`font-medium text-text-tertiary leading-tight whitespace-nowrap ${SLOT_LABEL[node.slot]} ${dim}`}
        >
          {node.label}
        </div>
      </div>
      <div className={`relative flex justify-center bg-surface ${SLOT_ICON_ROW[node.slot]}`}>
        <span className={`flex ${dim}`} data-testid="flow-node-icon" style={{ color: node.color }}>
          {node.icon}
        </span>
        {headAt("left")}
        {headAt("right")}
      </div>
      <div className="absolute top-full left-1/2 -translate-x-1/2 w-max bg-surface pt-1 px-1 flex flex-col items-center gap-1">
        <div className={`flex flex-col items-center gap-1 ${blockDim}`}>
          <div
            className={`tabular-nums font-semibold leading-none flex items-baseline whitespace-nowrap text-text ${SLOT_VALUE[node.slot]}${partDim}`}
          >
            <span>{node.value}</span>
            {node.unit && (
              <span className="text-micro text-text-tertiary font-semibold">{node.unit}</span>
            )}
          </div>
          {(node.sub || node.level) && (
            <div className="text-micro text-text-tertiary leading-none whitespace-nowrap">
              {node.level && node.sub ? (
                <span className={partDim.trim()}>{`${node.sub}, `}</span>
              ) : (
                node.sub
              )}
              {node.level}
            </div>
          )}
          {node.bar && <ShareBar bar={node.bar} slot={node.slot} />}
        </div>
        {headAt("bottom")}
      </div>
    </div>
  );
}

/**
 * The balance line (spec 197, FR-E1): the one answer the card gives first, in
 * the 40 px value size, before the reader has to decode the routes.
 */
function Headline({ headline }: { headline: FlowHeadline }) {
  return (
    <div className="mb-4" data-testid="flow-headline">
      <div className="flex items-center gap-2 text-small text-text-secondary">
        <span
          className="w-2 h-2 rounded-full shrink-0"
          style={{ background: headline.dotColor }}
          data-testid="flow-headline-dot"
        />
        {headline.label}
      </div>
      <div className="flex items-baseline gap-1.5 tabular-nums font-semibold text-value leading-tight text-text">
        <span>{headline.value}</span>
        {headline.unit && (
          <span className="text-lead font-semibold text-text-tertiary">{headline.unit}</span>
        )}
      </div>
      {headline.sentence && (
        <p className="text-small text-text-secondary mt-0.5">{headline.sentence}</p>
      )}
    </div>
  );
}

/**
 * One active route (spec 197, FR-E4): a halo (dark theme only), a band tinted
 * from the route's colour, of one width for every route (RIBBON_WIDTH), and a
 * three-dash wave moving along it at a speed that follows the power. Strokes
 * are non-scaling, so widths and dashes are screen pixels on the phone's
 * stretched viewBox as on a desktop; the narrow width is switched by the
 * diagram's container query. Under reduced motion the wave is hidden and
 * the band takes more colour (index.css).
 */
function Ribbon({ link, layout }: { link: FlowLinkSpec; layout: FlowLayout }): ReactNode {
  const wide = RIBBON_WIDTH.wide;
  const narrow = RIBBON_WIDTH.narrow;
  const d = layout.paths[link.edge];
  const vars = {
    "--flow-c": link.color,
    "--rw": `${narrow}px`,
    "--rw-wide": `${wide}px`,
  } as CSSProperties;
  // The CSS cycle has one fixed length (WAVE_PERIOD / WAVE_BASE_SPEED, 8.333 s); the power sets
  // the playback rate through the Web Animations API, which keeps the wave
  // where it is. Changing animation-duration instead re-derives the progress
  // from the elapsed time, and the wave jumped on every reading.
  const rate = waveRate(link.powerW);
  const waveRef = useRef<SVGGElement>(null);
  useEffect(() => {
    for (const el of waveRef.current?.querySelectorAll(".flow-wave") ?? []) {
      for (const anim of el.getAnimations?.() ?? []) anim.updatePlaybackRate(rate);
    }
  }, [rate]);
  const dashes = waveDashes(wide);
  return (
    <g style={vars} data-edge={link.edge} data-width={wide}>
      <path
        d={d}
        fill="none"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        className="flow-halo [stroke-width:calc(var(--rw)+9px)] @lg:[stroke-width:calc(var(--rw-wide)+9px)]"
      />
      <path
        d={d}
        fill="none"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        className="flow-band [stroke-width:var(--rw)] @lg:[stroke-width:var(--rw-wide)]"
        data-testid="flow-ribbon"
      />
      <g ref={waveRef} data-rate={rate}>
        {dashes.map((dash, i) => (
          <path
            key={i}
            d={d}
            fill="none"
            stroke={link.color}
            strokeOpacity={dash.opacity}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            className="flow-wave [stroke-width:var(--rw)] @lg:[stroke-width:var(--rw-wide)]"
            // Centred on the period's start without a custom property in the
            // keyframes (WebKit's weak spot): half a dash, the gap, half a dash.
            strokeDasharray={`${dash.length / 2} ${WAVE_PERIOD - dash.length} ${dash.length / 2} 0`}
            data-testid="flow-wave"
          />
        ))}
      </g>
    </g>
  );
}

export function FlowDiagram({ nodes, links, headline, ariaLabel }: FlowDiagramProps) {
  const lit = links.filter(isLit);
  const layout = flowLayout(nodes);
  // With a sentence for screen readers, everything visible is decoration to
  // them: the figures would otherwise be read twice, once out of order.
  const hidden = ariaLabel ? true : undefined;

  return (
    // The headline starts at the card's content edge, like a card's title,
    // whatever the card's width; the diagram is centred under it, in the
    // container whose width sizes the nodes and the ribbons (`@lg:`).
    <div role={ariaLabel ? "img" : undefined} aria-label={ariaLabel}>
      {headline && (
        <div aria-hidden={hidden}>
          <Headline headline={headline} />
        </div>
      )}
      <div className="@container max-w-[600px] mx-auto">
        <div className={`relative ${layout.box}`} aria-hidden={hidden}>
          <svg
            viewBox={`0 0 540 ${layout.height}`}
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full overflow-visible"
          >
            {/* Skeleton — every declared route that carries nothing stays
                faintly visible, so the whole circuit reads. */}
            {links
              .filter((l) => !isLit(l))
              .map((l) => (
                <path
                  key={`sk-${l.edge}`}
                  d={layout.paths[l.edge]}
                  fill="none"
                  stroke="var(--color-border)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            {lit.map((l) => (
              <Ribbon key={`rb-${l.edge}`} link={l} layout={layout} />
            ))}
          </svg>

          {nodes.map((n) => (
            <FlowNode
              key={n.slot}
              node={n}
              layout={layout}
              incoming={lit.filter((l) => layout.target[l.edge]?.slot === n.slot)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
