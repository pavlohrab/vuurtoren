/** Where the names on the ground of a page stand, in the map's own units. */
import { GROUND } from "./coast.js";
import { onLane } from "./coastParts.js";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The part of the map that a box of this size shows. `scale` is the pixels of one unit. */
export function groundView(width: number, height: number) {
  const { x, y, width: full, height: high } = GROUND.view;
  const scale = Math.min(height / high, width / GROUND.least);
  const across = width / scale;
  // A wide box keeps the land at its right edge and gets more sea. A narrow one loses land.
  return { x: Math.min(x, x + full - across), y, width: across, height: height / scale, scale };
}

const clamp = (low: number, n: number, high: number) => Math.max(low, Math.min(n, high));

/** Under this scale (a box of about 360 by 302) the names get smaller with the map. */
const SMALL = 0.78;

/** The sizes of the names: they grow with the map, and stay between two sizes on the screen. */
export function groundSizes(scale: number) {
  // The mock's numbers are for its own unit, which is 380/412 of one of ours.
  const drawn = Math.max(scale, SMALL);
  const mock = drawn * (380 / 412);
  const size = (px: number, low: number, high: number) => clamp(low, px * mock, high) / drawn;
  return {
    level: size(16, 14, 20),
    name: size(13.5, 13, 17),
    water: size(11.5, 12, 15),
    you: size(13, 13, 16),
  };
}
export type GroundSizes = ReturnType<typeof groundSizes>;

/** The end of a stop's name and its two base lines. */
export function tagAt(i: number, sizes: GroundSizes) {
  const foot = GROUND.feet[i]!;
  const y = foot.y - GROUND.tower * 1.92;
  return { x: foot.x - foot.gap, y, levelY: y - sizes.name * 1.03 };
}

const hits = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The lane as small boxes, a few units from each other. */
const LANE = Array.from({ length: 90 }, (_, i): Box => {
  const p = onLane(GROUND.legs, (GROUND.stops[3]! * i) / 89);
  const [x, y] = [Number(p.cx), Number(p.cy)];
  return { left: x - 2, top: y - 2, right: x + 2, bottom: y + 2 };
});

const TOWERS = GROUND.feet.map(({ x, y }): Box => ({
  left: x - GROUND.tower / 2 - 1,
  top: y - GROUND.tower * 1.72,
  right: x + GROUND.tower / 2 + 1,
  bottom: y + 2,
}));

/** The place of "You": right of the mark, or the first other side where nothing is in its way. */
export function youAt(
  mark: { x: number; y: number },
  names: readonly string[],
  sizes: GroundSizes,
) {
  const tags = names.map((name, i): Box => {
    const t = tagAt(i, sizes);
    return {
      left: t.x - name.length * sizes.name * 0.57,
      top: t.levelY - sizes.level * 0.8,
      right: t.x,
      bottom: t.y + sizes.name * 0.3,
    };
  });
  // "Waddenzee" is the one name of water that is near the lane.
  const wadden = GROUND.water[1]!;
  const waddenzee = Array.from({ length: 9 }, (_, i): Box => {
    const along = (i - 4) * sizes.water * 0.55;
    const turn = (wadden.turn * Math.PI) / 180;
    const [x, y] = [wadden.x + along * Math.cos(turn), wadden.y + along * Math.sin(turn)];
    const half = sizes.water / 2;
    return { left: x - half, top: y - half, right: x + half, bottom: y + half };
  });
  const taken = [...TOWERS, ...tags, ...LANE, ...waddenzee];
  const wide = sizes.you * 2.1;
  const near = 9;
  const places = [
    [12, 0],
    [-12 - wide, 0],
    [near, near + sizes.you * 0.3],
    [-near - wide, -near - sizes.you * 0.3],
    [-near - wide, near + sizes.you * 0.3],
    [near, -near - sizes.you * 0.3],
    [-wide / 2, 12 + sizes.you * 0.4],
    // Past the lighthouse that the mark stands at, or past the lane.
    [GROUND.tower + 14, 0],
    [GROUND.tower + 14, 12],
    [-22 - wide, 12],
  ].map(([dx, dy]) => ({ x: mark.x + dx!, y: mark.y + dy! }));
  const free = places.find(({ x, y }) => {
    const own = {
      left: x,
      top: y - sizes.you * 0.5,
      right: x + wide,
      bottom: y + sizes.you * 0.5,
    };
    return !taken.some((box) => hits(own, box));
  });
  return free ?? null;
}
