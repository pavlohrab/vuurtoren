import { MAP } from "./art.js";

/**
 * Where everything stands at each step of the intro. Pure numbers from the size of the page and
 * the places of its texts, so they can be compared with the mock's.
 */

/**
 * What moves. `lx` and `ly` are the lamp's place, `z` the log of the tower's scale, `hor` the
 * horizon, `bo` the ship's distance from the lamp in the drawing's units, `up` how far the view
 * has risen, `ba` how much of the ship shows. `th` is the turn of the light, `back` its beam to the
 * other side, `f0` to `f2` the far lamps, `bl` the ship's lamp, `fl` the light in the viewer's
 * face and `day` the circle of daylight.
 */
export type Key =
  | "lx"
  | "ly"
  | "z"
  | "hor"
  | "night"
  | "stars"
  | "coast"
  | "bo"
  | "up"
  | "ba"
  | "far"
  | "beam"
  | "back"
  | "th"
  | "f0"
  | "f1"
  | "f2"
  | "bl"
  | "fl"
  | "day";

export interface Box {
  W: number;
  H: number;
  wide: boolean;
  /** The margin at the sides. */
  M: number;
  /** Where the text of each step ends. */
  end: Record<1 | 2 | 3, number>;
  /** The top of the button. */
  by: number;
}

export type Pose = Record<
  "lx" | "ly" | "z" | "hor" | "stars" | "coast" | "bo" | "up" | "ba",
  number
>;

export interface Poses {
  /** The map's scale. */
  kk: number;
  /** There is room for the names of the towns. */
  names: boolean;
  0: Pose;
  1: Pose;
  2: Pose;
  /** `mx` and `my` are the place of the map. */
  3: Pose & { mx: number; my: number };
}

/** The tower's drawing is 300 x 540 px, and one of its units is 7.5 px. */
export const UNIT = 7.5;
/** The lamp's center and the rock's foot, in the drawing's units. */
export const LAMP = 16.9;
export const FOOT = 71.5;
/** The foot of the first lighthouse on the map. */
export const MAP_FOOT = MAP.a1[1] + ((FOOT - LAMP) * MAP.tw) / 40;

/** The tower `h` px high, with its foot at `base`. */
const tower = (lx: number, base: number, h: number) => ({
  lx,
  ly: base - ((FOOT - LAMP) * h) / 72,
  z: Math.log(h / 540),
});

export function poses({ W, H, wide, M, end, by }: Box): Poses {
  // The whole map, from the names on the sea to the country's east border. On a short phone the
  // south runs behind the button. The names keep their size, so a small map gives them more room.
  const names = wide || W >= 350;
  const east = 398;
  const label = wide ? 92 : names ? 80 : 24;
  const room = by - end[3];
  // The name of the last lighthouse stands above it, and 16 px stay free between that name and
  // the text.
  const over = 18 + (names ? 1.12 * 13.5 : 0) + 12.5;
  const kk = wide
    ? Math.min((H - 90) / 469, (W * 0.94 - M - 440 - label) / (east - 10))
    : Math.min(
        (W - 22 - label) / (east - 10),
        (room - 18) / 352,
        (room - over - 14) / (MAP_FOOT - MAP.b2),
      );
  const mx = wide ? W - 24 - east * kk : Math.max(20 + label - 10 * kk, W - 4 - east * kk);
  const my = wide
    ? H - 469 * kk - 24
    : Math.max(end[3] + 14 + Math.max(0, room - 469 * kk - 18) * 0.45, end[3] + over - MAP.b2 * kk);
  const map = {
    lx: mx + MAP.a1[0] * kk,
    ly: my + MAP.a1[1] * kk,
    z: Math.log((MAP.tw * kk) / 300),
    hor: -H * 0.12,
    stars: 0,
    coast: 1,
    bo: MAP.bo,
    up: 1,
    ba: 1,
    mx,
    my,
  };
  // Below the edge, also in a low window, so no light of the far lamps shows under the logo.
  const below = Math.max(H * 1.04, H + 21);
  const night = { stars: 1, up: 0, ba: 1 };
  if (wide) {
    const h1 = H * 0.56;
    const b1 = H * 0.8;
    const h2 = H * 0.76;
    const b2 = H * 0.92;
    return {
      kk,
      names,
      0: {
        ...tower(W / 2, H * 0.68, H * 0.5),
        hor: below,
        stars: 0,
        coast: 1,
        up: 0,
        bo: -(W * 0.74 + 50) / (h1 / 72),
        ba: 0,
      },
      1: {
        ...tower(W * 0.74, b1, h1),
        ...night,
        hor: b1 - h1 * 0.15,
        coast: 1,
        bo: (-W * 0.25) / (h1 / 72),
      },
      2: { ...tower(W * 0.55, b2, h2), ...night, hor: b2 - h2 * 0.15, coast: 1.35, bo: MAP.bo },
      3: map,
    };
  }
  const b1 = Math.min(by - 30, H * 0.8);
  const h1 = Math.max(120, Math.min(H * 0.42, b1 - end[1] - 22));
  const b2 = by - 20;
  const h2 = Math.max(130, Math.min(H * 0.56, b2 - end[2] - 18));
  return {
    kk,
    names,
    0: {
      ...tower(W / 2, H * 0.6, H * 0.36),
      hor: below,
      stars: 0,
      coast: 1,
      up: 0,
      bo: -(W * 0.68 + 40) / (h1 / 72),
      ba: 0,
    },
    1: {
      ...tower(W * 0.68, b1, h1),
      ...night,
      hor: b1 - h1 * 0.17,
      coast: 1,
      bo: -Math.max((W * 0.48) / (h1 / 72), 27),
    },
    2: { ...tower(W * 0.29, b2, h2), ...night, hor: b2 - h2 * 0.15, coast: 1.4, bo: MAP.bo },
    3: map,
  };
}
