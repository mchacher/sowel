/**
 * FlowDiagram geometry, types and cadence (spec 157, reworked by spec 197).
 *
 * Split from the component so the .tsx exports a component and nothing else —
 * react-refresh requires it, and it is the same reason `vmcSpeed.ts` sits
 * beside VmcControl (spec 153).
 */

import type { ReactNode } from "react";

/**
 * The fixed positions a node can occupy. `bottom` is the home battery (spec
 * 258), in the middle under the house; a diagram without it has three nodes.
 */
export type FlowSlot = "focal" | "left" | "right" | "bottom";

/**
 * A route between two slots. The bottom edge exists in both directions because
 * the two surfaces traverse it opposite ways, and the wave must travel the
 * right way round.
 */
export type FlowEdge =
  | "leftToFocal"
  | "rightToFocal"
  | "rightToLeft"
  | "leftToRight"
  | "rightToBottom"
  | "leftToBottom"
  | "bottomToLeft"
  | "bottomToFocal";

/**
 * The viewBox is 540 × 290 (spec 197). It was 540 × 360 while a status tag
 * sat in a band under the bottom route; the headline above the diagram
 * replaced the tag.
 *
 * The routes run between the node centres and pass under the nodes, which are
 * the card's colour and mask them:
 *   focal  (270,  65)   the icon's centre: the top routes arrive at its height
 *   left   ( 60, 180)
 *   right  (480, 180)
 *
 * The narrow and wide sizes switch on the diagram's own width, a container
 * query at 32 rem (`@lg:`), not on the screen's: from `lg` the Live diagram
 * sits in a 7/12 column, 360 px wide at 1024 px with the sidebar open.
 */
export const VIEWBOX_HEIGHT = 290;

/** The routes of the three-node diagram: none touches the bottom slot. */
type ThreeNodeEdge = "leftToFocal" | "rightToFocal" | "rightToLeft" | "leftToRight";

export const PATHS: Record<ThreeNodeEdge, string> = {
  leftToFocal: "M 60 180 V 75 Q 60 65 70 65 H 270",
  rightToFocal: "M 480 180 V 75 Q 480 65 470 65 H 270",
  rightToLeft: "M 480 180 V 255 Q 480 270 470 270 H 70 Q 60 270 60 255 V 180",
  leftToRight: "M 60 180 V 255 Q 60 270 70 270 H 470 Q 480 270 480 255 V 180",
};

/**
 * Where each node's icon centre sits, in % of the diagram (x of 540, y of 290).
 * The satellites sit at y 165, above the routes' own corner (180): their value,
 * sub-line and bar hang below the icon, and a route arriving from the bottom
 * run needs a straight leg under them for its head (at y 180 the head landed
 * in the run's curve on a UPS charging, 520 px wide).
 */
export const SLOT_ANCHOR: Record<Exclude<FlowSlot, "bottom">, { left: number; top: number }> = {
  focal: { left: 50, top: (65 / VIEWBOX_HEIGHT) * 100 },
  left: { left: (60 / 540) * 100, top: (165 / VIEWBOX_HEIGHT) * 100 },
  right: { left: (480 / 540) * 100, top: (165 / VIEWBOX_HEIGHT) * 100 },
};

/**
 * The icon row of a node. The focal row is as wide as the gap the top routes
 * leave on each side of the house (the design's 2 × 50 px narrow, 2 × 64 px
 * wide), so the arrowheads land at a fixed distance from the icon whatever
 * the label; a satellite's row is its icon with a little air.
 */
export const SLOT_ICON_ROW: Record<FlowSlot, string> = {
  focal: "w-[100px] @lg:w-[128px]",
  left: "px-1",
  right: "px-1",
  bottom: "px-1",
};

export const SLOT_LABEL: Record<FlowSlot, string> = {
  focal: "text-caption @lg:text-small",
  left: "text-micro @lg:text-small",
  right: "text-micro @lg:text-small",
  bottom: "text-micro @lg:text-small",
};

export const SLOT_VALUE: Record<FlowSlot, string> = {
  focal: "text-title @lg:text-display gap-1",
  left: "text-body @lg:text-title gap-0.5 @lg:gap-1",
  right: "text-body @lg:text-title gap-0.5 @lg:gap-1",
  bottom: "text-body @lg:text-title gap-0.5 @lg:gap-1",
};

/** Width of a node's share bar: 76 / 96 px under the focal value, 58 / 72 px under a satellite's. */
export const SLOT_BAR: Record<FlowSlot, string> = {
  focal: "w-[76px] @lg:w-[96px]",
  left: "w-[58px] @lg:w-[72px]",
  right: "w-[58px] @lg:w-[72px]",
  bottom: "w-[58px] @lg:w-[72px]",
};

/** The same for a bar of three parts (spec 258), whose three figures need the room. */
export const SLOT_BAR_WIDE: Record<FlowSlot, string> = {
  focal: "w-[108px] @lg:w-[124px]",
  left: "w-[88px] @lg:w-[104px]",
  right: "w-[88px] @lg:w-[104px]",
  bottom: "w-[88px] @lg:w-[104px]",
};

/**
 * Spec 197 (FR-E7) — the share bar under a node's value: the parts the node
 * receives or gives, in route order (grid, battery, solar into the house; the
 * house, the battery, the grid out of the panel), each in its route's colour, with its
 * pre-formatted percentage. A single part under 1 is a level (a UPS load, a
 * battery charge): the track shows the rest, and no figure is repeated.
 */
export interface FlowShareBar {
  parts: { share: number; color: string; label?: string }[];
}

export interface FlowNodeSpec {
  slot: FlowSlot;
  label: string;
  /** Fully styled icon — callers size it (w-11 @lg:w-14 focal, w-9 @lg:w-10 satellites). */
  icon: ReactNode;
  /** Pre-formatted value; the diagram never formats. */
  value: string;
  unit?: string;
  /** Optional second line under the value (« import », « en décharge »). */
  sub?: string;
  /** Paints the icon only; the value is always in ink (#1126). */
  color: string;
  /** The share bar under the value; omit for a node with nothing to split. */
  bar?: FlowShareBar;
  /**
   * Idle. Only the contents dim: the boxes stay opaque, since they mask the
   * routes that start under them.
   */
  dimmed?: boolean;
  /** After `sub`, in full ink on a dimmed node with its bar: a battery's level holds at 0 W. */
  level?: string;
}

export interface FlowLinkSpec {
  edge: FlowEdge;
  color: string;
  /** False → the route is drawn as skeleton only, with no ribbon and no wave. */
  active: boolean;
  /**
   * Absolute watts on the route (spec 197): the wave's speed follows it (the
   * ribbon's width does not). Omit for a link with no reading (a UPS charging
   * loop): its wave moves at the slowest speed.
   */
  powerW?: number;
}

/**
 * The balance line above the diagram (spec 197, FR-E1): what the card answers
 * first. A coloured dot and a label, one large figure, an optional sentence.
 */
export interface FlowHeadline {
  /** Colour of the 8 px dot before the label: a fill, never text. */
  dotColor: string;
  label: string;
  /** Pre-formatted figure, in ink. */
  value: string;
  unit?: string;
  sentence?: ReactNode;
}

export interface FlowDiagramProps {
  nodes: FlowNodeSpec[];
  links: FlowLinkSpec[];
  /** The balance line, rendered above the diagram. */
  headline?: FlowHeadline;
  /**
   * Sentence describing the whole flow for screen readers. When given, the
   * visible headline, nodes and share bars are hidden from assistive
   * technology, so the figures are not read twice.
   */
  ariaLabel?: string;
}

/**
 * Spec 197 (FR-E4.1, amended) — every active ribbon has the same width, in
 * screen pixels: the maintainer found a width that followed the power ugly
 * (« ça fait moche »). How much flows is told by the wave's speed and the
 * share bars under the nodes. Narrow diagrams (under 32 rem) take the
 * narrow width, switched by the container query.
 */
export const RIBBON_WIDTH = { narrow: 5, wide: 6 } as const;

/** The wave's speed in screen pixels a second: 18 px/s near zero, √-scaled, flat from 8 kW. */
export function waveSpeed(powerW: number | undefined): number {
  const p = Math.min(Math.abs(powerW ?? 0), 8000);
  return 18 + 70 * Math.sqrt(p / 3000);
}

/** One wave every 150 px along the ribbon (keep in step with `flow-wave` in index.css). */
export const WAVE_PERIOD = 150;

/** The speed the CSS cycle runs at, rate 1: one period at 18 px/s (index.css). */
export const WAVE_BASE_SPEED = 18;

/** The wave's playback rate against the CSS cycle, two decimals. */
export function waveRate(powerW: number | undefined): number {
  return Math.round((waveSpeed(powerW) / WAVE_BASE_SPEED) * 100) / 100;
}

/**
 * The wave: three dashes stacked on one path, centred on each other, longest
 * and faintest first, so the colour swells and fades instead of marching in
 * beads. Lengths in screen pixels, from the ribbon's width.
 */
export function waveDashes(width: number): { length: number; opacity: number }[] {
  const L = 26 + 2 * width;
  return [
    { length: L, opacity: 0.3 },
    { length: L * 0.6, opacity: 0.55 },
    { length: L * 0.3, opacity: 1 },
  ];
}

/** Below this, a route is noise: skeleton only, no ribbon. */
export const FLOW_FLOOR_W = 5;

/** The arrowhead at the route's end, sized on the ribbon: base w + 10, length 0.55 w + 7. */
export function headSize(width: number): { base: number; length: number } {
  return { base: width + 10, length: width * 0.55 + 7 };
}

/** The side of a node a route enters by. No route enters from above. */
export type FlowSide = "left" | "right" | "bottom";

type RouteTarget = { slot: FlowSlot; side: FlowSide };

/** Which node a route enters, and on which side of it. */
export const ROUTE_TARGET: Record<ThreeNodeEdge, RouteTarget> = {
  leftToFocal: { slot: "focal", side: "left" },
  rightToFocal: { slot: "focal", side: "right" },
  rightToLeft: { slot: "left", side: "bottom" },
  leftToRight: { slot: "right", side: "bottom" },
};

/** Everything that places the nodes and the routes of one diagram. */
export interface FlowLayout {
  /** Height of the viewBox, 540 wide. */
  height: number;
  paths: Partial<Record<FlowEdge, string>>;
  anchor: Partial<Record<FlowSlot, { left: number; top: number }>>;
  target: Partial<Record<FlowEdge, RouteTarget>>;
  /** Classes for the drawing's height: fixed on a phone, by ratio from 32 rem. */
  box: string;
}

/** Three nodes: the UPS panel, and Live in a home without a battery. */
export const THREE_NODES: FlowLayout = {
  height: VIEWBOX_HEIGHT,
  paths: PATHS,
  anchor: SLOT_ANCHOR,
  target: ROUTE_TARGET,
  box: "h-[280px] @lg:h-auto @lg:aspect-[54/29]",
};

const FOUR_HEIGHT = 350;
const inFour = (x: number, y: number) => ({
  left: (x / 540) * 100,
  top: (y / FOUR_HEIGHT) * 100,
});

/**
 * Spec 258: the battery in the middle, under the house. House, grid and
 * production keep their places, the battery joins each of them by a straight
 * line, and the export passes below it: no two routes cross. The satellites
 * sit lower than in the three-node diagram, to leave the battery's route to
 * the house a visible length under the house's figure.
 */
export const FOUR_NODES: FlowLayout = {
  height: FOUR_HEIGHT,
  paths: {
    leftToFocal: "M 60 235 V 75 Q 60 65 70 65 H 270",
    rightToFocal: "M 480 235 V 75 Q 480 65 470 65 H 270",
    rightToLeft: "M 480 235 V 320 Q 480 335 470 335 H 70 Q 60 335 60 320 V 235",
    rightToBottom: "M 480 235 H 270",
    leftToBottom: "M 60 235 H 270",
    bottomToLeft: "M 270 235 H 60",
    bottomToFocal: "M 270 235 V 65",
  },
  anchor: {
    focal: inFour(270, 65),
    left: inFour(60, 235),
    right: inFour(480, 235),
    bottom: inFour(270, 235),
  },
  target: {
    leftToFocal: { slot: "focal", side: "left" },
    rightToFocal: { slot: "focal", side: "right" },
    rightToLeft: { slot: "left", side: "bottom" },
    rightToBottom: { slot: "bottom", side: "right" },
    leftToBottom: { slot: "bottom", side: "left" },
    bottomToLeft: { slot: "left", side: "right" },
    bottomToFocal: { slot: "focal", side: "bottom" },
  },
  box: "h-[340px] @lg:h-auto @lg:aspect-[54/35]",
};

/** The layout follows the nodes: four as soon as one sits in the bottom slot. */
export function flowLayout(nodes: readonly Pick<FlowNodeSpec, "slot">[]): FlowLayout {
  return nodes.some((n) => n.slot === "bottom") ? FOUR_NODES : THREE_NODES;
}
