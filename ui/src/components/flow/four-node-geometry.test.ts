import { describe, expect, it } from "vitest";
import {
  FOUR_NODES,
  PATHS,
  ROUTE_TARGET,
  SLOT_ANCHOR,
  THREE_NODES,
  flowLayout,
  type FlowEdge,
  type FlowSlot,
} from "./flow-geometry";

type Point = [number, number];

/** The points of a route: M, H, V as given, each Q curve in ten steps. */
function trace(d: string): Point[] {
  const t = d.split(/\s+/);
  const pts: Point[] = [];
  for (let i = 0; i < t.length;) {
    const [x, y] = pts.at(-1) ?? [0, 0];
    const n = (k: number) => Number(t[i + k]);
    if (t[i] === "M") {
      pts.push([n(1), n(2)]);
      i += 3;
    } else if (t[i] === "H") {
      pts.push([n(1), y]);
      i += 2;
    } else if (t[i] === "V") {
      pts.push([x, n(1)]);
      i += 2;
    } else if (t[i] === "Q") {
      for (let s = 1; s <= 10; s++) {
        const u = s / 10;
        const at = (a: number, b: number, c: number) =>
          (1 - u) ** 2 * a + 2 * u * (1 - u) * b + u * u * c;
        pts.push([at(x, n(1), n(3)), at(y, n(2), n(4))]);
      }
      i += 5;
    } else throw new Error(`unknown command ${t[i]}`);
  }
  return pts;
}

/** Every point where two polylines meet, each segment sampled per unit. */
function meetings(a: Point[], b: Point[]): Point[] {
  const sample = (pts: Point[]) =>
    pts.slice(1).flatMap(([x2, y2], i) => {
      const [x1, y1] = pts[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1)));
      return Array.from({ length: steps + 1 }, (_, k): Point => [
        x1 + ((x2 - x1) * k) / steps,
        y1 + ((y2 - y1) * k) / steps,
      ]);
    });
  const sb = sample(b);
  return sample(a).filter(([x, y]) => sb.some(([u, v]) => Math.hypot(x - u, y - v) < 1));
}

/** The nodes' centres in viewBox units. */
const centres = Object.entries(FOUR_NODES.anchor).map(([slot, p]): [FlowSlot, Point] => [
  slot as FlowSlot,
  [(p.left / 100) * 540, (p.top / 100) * FOUR_NODES.height],
]);

// The two directions of one line are never drawn together.
const EDGES = (Object.keys(FOUR_NODES.paths) as FlowEdge[]).filter((e) => e !== "bottomToLeft");

describe("the four-node layout (spec 258)", () => {
  it("is used only when a node sits in the bottom slot", () => {
    const three = [{ slot: "focal" }, { slot: "left" }, { slot: "right" }] as const;
    expect(flowLayout(three)).toBe(THREE_NODES);
    expect(flowLayout([])).toBe(THREE_NODES);
    expect(flowLayout([...three, { slot: "bottom" }])).toBe(FOUR_NODES);
  });

  it("leaves the three-node layout as it was", () => {
    expect(THREE_NODES).toEqual({
      height: 290,
      paths: PATHS,
      anchor: SLOT_ANCHOR,
      target: ROUTE_TARGET,
      box: "h-[280px] @lg:h-auto @lg:aspect-[54/29]",
    });
    expect(PATHS).toEqual({
      leftToFocal: "M 60 180 V 75 Q 60 65 70 65 H 270",
      rightToFocal: "M 480 180 V 75 Q 480 65 470 65 H 270",
      rightToLeft: "M 480 180 V 255 Q 480 270 470 270 H 70 Q 60 270 60 255 V 180",
      leftToRight: "M 60 180 V 255 Q 60 270 70 270 H 470 Q 480 270 480 255 V 180",
    });
  });

  it("draws the six routes of a house with a battery", () => {
    expect([...EDGES].sort()).toEqual(
      [
        "leftToFocal",
        "rightToFocal",
        "bottomToFocal",
        "rightToBottom",
        "leftToBottom",
        "rightToLeft",
      ].sort(),
    );
  });

  const pairs = EDGES.flatMap((a, i) => EDGES.slice(i + 1).map((b) => [a, b] as const));
  it.each(pairs)("%s and %s never cross: they meet at a node or not at all", (a, b) => {
    for (const [x, y] of meetings(trace(FOUR_NODES.paths[a]!), trace(FOUR_NODES.paths[b]!))) {
      const near = Math.min(...centres.map(([, [u, v]]) => Math.hypot(x - u, y - v)));
      expect(near, `${a} meets ${b} at ${x},${y}`).toBeLessThanOrEqual(1);
    }
  });

  it("would see a crossing (the check itself)", () => {
    const across = trace("M 60 235 H 480");
    const down = trace("M 200 65 V 335");
    expect(meetings(across, down).length).toBeGreaterThan(0);
  });

  it.each(Object.entries(FOUR_NODES.target))(
    "%s ends on the node it says it enters",
    (edge, to) => {
      const end = trace(FOUR_NODES.paths[edge as FlowEdge]!).at(-1)!;
      const [, centre] = centres.find(([slot]) => slot === to.slot)!;
      expect(end[0]).toBeCloseTo(centre[0], 5);
      expect(end[1]).toBeCloseTo(centre[1], 5);
    },
  );

  it("runs the grid's line to the battery both ways", () => {
    const back = trace(FOUR_NODES.paths.bottomToLeft!).reverse();
    expect(back).toEqual(trace(FOUR_NODES.paths.leftToBottom!));
  });
});
