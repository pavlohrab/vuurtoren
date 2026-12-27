import { MAP } from "./art.js";
import { FOOT, LAMP, MAP_FOOT, UNIT, type Poses } from "./poses.js";
import type { Story } from "./story.js";

/**
 * The drawing of the intro on its canvas: sky, sea, coast, far lighthouses, the light and the day.
 * The tower, the ship and the route are drawings of their own above it, which stage.ts moves.
 */

export interface View {
  W: number;
  H: number;
  wide: boolean;
  /** Pixels of the canvas in one px. */
  density: number;
  dark: boolean;
  still: boolean;
  /** What the phone keeps for itself at the top. */
  safeTop: number;
}

/** Left, top, right, bottom. */
export type Rect = readonly [number, number, number, number];
export type TextId = "1" | "2" | "2b" | "3";

export interface Scene {
  poses: Poses;
  /** The corner with the texts: its right side, its top and its bottom. No stars in it. */
  corner: readonly [right: number, top: number, bottom: number];
  /** What stays free of waves at each text. */
  free: Record<TextId, Free>;
  /** No far lighthouse under these two. */
  button: Rect;
  text: Rect;
  /** How far the view has risen when the horizon would reach the text. */
  lift: number;
}

/** A soft shadow of a text, colored like the sea. */
interface Free {
  picture: HTMLCanvasElement;
  low: number;
  right: number;
  tone: string;
}

/** What one moment of the story comes to on the page. */
export interface Moment {
  /** How much night it is. */
  night: number;
  /** The tower's scale, and one unit of its drawing in px. */
  scale: number;
  unit: number;
  /** The foot of the rock. */
  base: number;
  /** The ship's scale and place. */
  shipScale: number;
  shipX: number;
  shipY: number;
  beam: number;
  /** The length of the light, and where it points: `across` is 1 to the right and -1 to the left,
   * `front` is 1 when it points at the viewer. */
  length: number;
  across: number;
  front: number;
  day: number;
  /** The radius of the daylight when it covers the page. */
  reach: number;
}

type Rgb = readonly [number, number, number];
const SKY: Rgb = [22, 17, 14];
const SEA: Rgb = [41, 33, 26];
const INK: Rgb = [203, 185, 162];
const HOT: Rgb = [255, 204, 118];
const LAND: Rgb = [30, 24, 19];
const SHORE: Rgb = [54, 44, 35];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];
const rgb = (c: Rgb, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const smooth = (v: number) => {
  const q = clamp(v);
  return q * q * (3 - 2 * q);
};
/** The same "random" number each time. */
const rnd = (i: number, k: number) => {
  const v = Math.sin(i * 91.7 + k * 47.3) * 43758.5;
  return v - Math.floor(v);
};
const STARS = Array.from({ length: 70 }, (_, i) => ({
  x: rnd(i, 1),
  y: rnd(i, 2) * 0.92,
  r: 0.5 + rnd(i, 3) ** 3 * 1.2,
  phase: rnd(i, 4) * 6.28,
}));
const MOTES = Array.from({ length: 30 }, (_, i) => ({
  x: rnd(i, 5),
  y: rnd(i, 6) * 2 - 1,
  r: 0.6 + rnd(i, 7) * 1.1,
  phase: rnd(i, 8) * 6.28,
}));

const BEAM_W = 640;
const BEAM_H = 400;
/** Half the width of the light at `u` of its length. */
const spread = (u: number) => 0.042 + 0.185 * u;

export function momentOf(view: View, story: Story): Moment {
  const { W, H, wide } = view;
  const { cur, step } = story;
  const scale = Math.exp(cur.z);
  const unit = scale * UNIT;
  const base = cur.ly + (FOOT - LAMP) * unit;
  const shipScale = Math.max(unit * 0.19, (wide ? 20 : 16) / 44);
  const across = Math.cos(cur.th);
  return {
    night: clamp(cur.night),
    scale,
    unit,
    base,
    shipScale,
    // Always on the water beside the rock.
    shipX: cur.lx + Math.min(cur.bo * unit, -20 * unit - 22 * shipScale),
    shipY: base + 0.2 * unit,
    beam: clamp(cur.beam),
    length:
      step === 0
        ? W * 0.8
        : step === 3
          ? Math.max(60 * unit, 84)
          : Math.max(W * 0.4, across >= 0 ? W - cur.lx : cur.lx) * 1.2,
    across,
    front: clamp(Math.sin(-cur.th)) ** 3,
    day: clamp(cur.day),
    reach: Math.hypot(Math.max(cur.lx, W - cur.lx), Math.max(cur.ly, H - cur.ly)) + 30,
  };
}

function newCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}
/** Gives the memory back. */
function empty(c: HTMLCanvasElement) {
  c.width = c.height = 0;
}

/**
 * A picture of a box with a soft edge of 40 px, at a quarter of the size, for the place behind a
 * text.
 */
export function soften({ W, H }: View, box: Rect): HTMLCanvasElement {
  const [x0, y0, x1, y1] = box;
  const [c, g] = newCanvas(Math.ceil(W / 4), Math.ceil(H / 4));
  const d = g.createImageData(c.width, c.height);
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const X = x * 4 + 2;
      const Y = y * 4 + 2;
      const q = Math.hypot(Math.max(0, x0 - X, X - x1), Math.max(0, y0 - Y, Y - y1));
      d.data[(y * c.width + x) * 4 + 3] = 255 * (1 - smooth(q / 40));
    }
  g.putImageData(d, 0, 0);
  return c;
}

/**
 * The light is one soft picture, made once: brightest at the lamp, thin rays in it, and no edge
 * anywhere.
 */
function beamPicture(): HTMLCanvasElement {
  const [c, g] = newCanvas(BEAM_W, BEAM_H);
  const d = g.createImageData(BEAM_W, BEAM_H);
  for (let y = 0; y < BEAM_H; y++)
    for (let x = 0; x < BEAM_W; x++) {
      const u = x / BEAM_W;
      const v = (y - BEAM_H / 2 + 0.5) / BEAM_W;
      const a = v / spread(u);
      const ray = 1 + 0.07 * Math.sin(a * 11 + 1) + 0.035 * Math.sin(a * 27);
      const light =
        Math.exp(-Math.pow(Math.abs(a), 2.3) * 1.15) *
        Math.pow(1 - u, 0.75) *
        (0.62 + 0.38 * Math.exp(-u * 5)) *
        ray;
      const i = (y * BEAM_W + x) * 4;
      const h = Math.exp(-u * 9);
      d.data[i] = 255;
      d.data[i + 1] = 196 + 34 * h;
      d.data[i + 2] = 106 + 80 * h;
      d.data[i + 3] = 255 * clamp(light) + rnd(i, 3) * 1.6 - 0.8;
    }
  g.putImageData(d, 0, 0);
  return c;
}

export class Painter {
  private readonly cx: CanvasRenderingContext2D;
  private readonly beamPic = beamPicture();
  /** The coast by day. */
  private readonly dayPic = document.createElement("canvas");
  private readonly coastPaths = { nl: new Path2D(MAP.nl), lk: new Path2D(MAP.lk) };
  private scene: Scene | null = null;
  private density = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const cx = canvas.getContext("2d");
    if (!cx) throw new Error("The intro needs a canvas.");
    this.cx = cx;
  }

  /** The canvas gets the size of the page, which also clears it. */
  fit({ W, H, density }: View): void {
    this.density = density;
    this.canvas.width = Math.round(W * density);
    this.canvas.height = Math.round(H * density);
  }

  /** The places of a new size. The pictures of the old one are let go. */
  setScene(scene: Scene): void {
    this.freePictures();
    this.scene = scene;
  }

  destroy(): void {
    this.freePictures();
    this.scene = null;
    for (const c of [this.canvas, this.beamPic, this.dayPic]) empty(c);
  }

  private freePictures(): void {
    if (this.scene) for (const f of Object.values(this.scene.free)) empty(f.picture);
  }

  /**
   * The coast by day, the route's own map, painted once at its final size. It is made before the
   * story starts, so the last move has nothing left to prepare.
   */
  paintDay(view: View, poses: Poses, color: (token: string) => string): void {
    const { density } = view;
    const c = this.dayPic;
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const g = c.getContext("2d")!;
    const k = poses.kk;
    const { mx, my } = poses[3];
    const { nl, lk } = this.coastPaths;
    const abroad = new Path2D(MAP.ab);
    // Where the coast goes on out of the picture. The route's map ends in the west at Dunkirk.
    const west = new Path2D("M-43 409L-500 640M455 -.3L900 -40");
    const sea = color("--sea");
    const ink = color("--tower");
    const land = color("--abroad");
    const line = color("--sea-line");
    const gap = Math.max(2.6, 412 / 150);
    g.fillStyle = sea;
    g.fillRect(0, 0, c.width, c.height);
    g.setTransform(density * k, 0, 0, density * k, mx * density, my * density);
    g.lineJoin = "round";
    // The lines in the water around the coast, from the outside in.
    for (let i = 6; i >= 1; i--) {
      for (const [stroke, w, alpha] of [
        [line, 0.9, 0.95 - i * 0.12],
        [sea, -0.9, 1],
      ] as const) {
        g.strokeStyle = stroke;
        g.globalAlpha = alpha;
        g.lineWidth = 2 * i * gap + w * Math.max(1, 1 / k);
        g.stroke(nl);
        g.stroke(abroad);
        g.stroke(west);
      }
    }
    g.globalAlpha = 1;
    g.fillStyle = color("--land");
    g.fill(nl);
    g.strokeStyle = ink;
    g.lineWidth = 1.3;
    g.stroke(nl);
    g.fillStyle = land;
    g.fill(abroad);
    g.setLineDash([1, 3]);
    g.lineCap = "round";
    g.globalAlpha = 0.6;
    g.lineWidth = 1;
    const low = g.createLinearGradient(0, 470, 0, 524);
    low.addColorStop(0, ink);
    low.addColorStop(1, land);
    g.strokeStyle = low;
    g.save();
    g.clip(new Path2D("M-900 -900H1500V1500H-900ZM-42 440V900H130V440Z"), "evenodd");
    g.stroke(abroad);
    g.restore();
    g.stroke(west);
    g.setLineDash([]);
    g.globalAlpha = 1;
    g.fillRect(-900, MAP.south, 2400, 900);
    g.fill(new Path2D("M-43.7 409.8L-500 640.8V900H-39.5V412H-43.7ZM453.6 .6L900 -39V900H453.6Z"));
    g.strokeStyle = ink;
    g.fillStyle = sea;
    g.fill(lk, "evenodd");
    g.lineWidth = 0.9;
    g.stroke(lk);
  }

  draw(view: View, story: Story, m: Moment): void {
    const { scene, cx } = this;
    if (!scene) return;
    const { W, H, density, dark, still } = view;
    const { cur, now: t, step } = story;
    const { night: n, unit: U, base, beam: B, across: c, front, length: L } = m;
    const hor = cur.hor;
    const up = clamp(cur.up);

    // Night comes and goes through one warm tone: dusk on the way in, daybreak on the way out.
    const paper: Rgb = dark ? [21, 18, 16] : [236, 229, 217];
    const glow: Rgb = dark ? [58, 41, 27] : [132, 96, 62];
    let sky = n > 0.5 ? mix(glow, SKY, smooth((n - 0.5) * 2)) : mix(paper, glow, smooth(n * 2));
    // As the view rises there is only water left. The sky takes its tone before the horizon comes
    // to the text.
    const gone = smooth(up / scene.lift);
    const air = 1 - gone;
    if (gone > 0) sky = mix(sky, SEA, gone);
    const water = rgb(mix(sky, SEA, n));
    cx.setTransform(density, 0, 0, density, 0, 0);
    cx.fillStyle = rgb(sky);
    cx.fillRect(0, 0, W, H);

    // At dusk the roof has the tone of the sky for a moment. The lamp lights the air behind it, so
    // the roof stays visible.
    const dusk = dark || n > 0.98 ? 0 : Math.exp(-(((n - 0.7) / 0.17) ** 2));
    if (dusk > 0.02) {
      const r = 17 * U;
      const g = cx.createRadialGradient(cur.lx, cur.ly, 0, cur.lx, cur.ly, r);
      for (const [q, a] of [
        [0, 0.8],
        [0.35, 0.75],
        [0.6, 0.42],
        [0.8, 0.13],
        [1, 0],
      ] as const)
        g.addColorStop(q, rgb([222, 168, 104], a * dusk));
      cx.fillStyle = g;
      cx.fillRect(cur.lx - r, cur.ly - r, 2 * r, 2 * r);
    }

    if (cur.stars > 0.02) {
      const [right, top, bottom] = scene.corner;
      for (const s of STARS) {
        const x = s.x * W;
        const y = s.y * hor * 0.96;
        if (y > hor - 40 || y > H || y < 60 + view.safeTop) continue;
        if (x < right && y > top && y < bottom) continue;
        const blink = still ? 0.5 : Math.sin(t * 0.8 + s.phase) ** 2;
        cx.fillStyle = rgb(
          [226, 217, 202],
          clamp(cur.stars) * n * (0.22 + 0.38 * blink) * (1 - 0.6 * front) * air,
        );
        cx.beginPath();
        cx.arc(x, y, s.r, 0, 7);
        cx.fill();
      }
    }

    const sea = hor < H + 20 && cur.day < 0.985; // the day covers it all
    if (sea) this.farCoast(view, story, scene, n, air);

    if (B > 0.01) {
      const dir = c >= 0 ? 1 : -1;
      const tilt = still ? 0 : Math.sin(t * 0.45) * 0.01;
      const a = B * (n > 0.5 ? 0.88 : 0.8);
      const tall = 0.75 + 0.25 * Math.abs(c) + front * 0.8;
      this.beam(cur.lx, cur.ly, dir, L * Math.max(0.05, Math.abs(c)), a, tilt, tall);
      const other = Math.min(L * 0.5, 34 * U) * Math.abs(c);
      this.beam(cur.lx, cur.ly, -dir, other, a * 0.5 * clamp(cur.back), -tilt);
    }

    if (sea) {
      cx.fillStyle = water;
      cx.fillRect(0, hor, W, H - hor + 2);
      cx.strokeStyle = rgb(INK, 0.7 * n * air);
      cx.lineWidth = 1.2;
      cx.beginPath();
      cx.moveTo(0, hor);
      cx.lineTo(W, hor);
      cx.stroke();
      const lit = B * (0.35 + 0.65 * Math.abs(c));
      this.waves(view, story, base, n, up, lit, c);
      const shore = smooth((up - 0.42) / 0.4) * n;
      if (shore > 0.01 && cur.day < 0.995) this.coast(view, story, scene, shore, base);
      const id: TextId =
        step === 2 && story.lamp ? "2b" : (String(clamp(step, 1, 3)) as "1" | "2" | "3");
      this.clearText(view, scene.free[id], hor, water);

      // The rings around the rock, as the route's map draws them around the coast.
      const f = still ? 0 : Math.sin(t * 0.9) * 0.25;
      const ring = (i: number) => {
        cx.beginPath();
        cx.ellipse(
          cur.lx,
          base - 0.9 * U,
          (18.6 + i * 2.1 + f * i * 0.3) * U,
          (1 + i * 0.85 + f * 0.2) * U,
          0,
          0,
          7,
        );
      };
      cx.globalAlpha = smooth((base - hor) / (7 * U)) * n * (1 - shore);
      ring(3.5);
      cx.fillStyle = water;
      cx.fill();
      for (let i = 0; i < 4; i++) {
        ring(i);
        cx.lineWidth = 1.2;
        cx.strokeStyle = rgb(mix(INK, HOT, lit * 0.8), (0.75 - i * 0.16) * n);
        cx.stroke();
      }
      cx.globalAlpha = 1;
      this.wake(story, m, n);
    }

    // Specks in the air show only where the light is.
    if (B > 0.05 && n > 0.5 && step !== 3) {
      const dir = c >= 0 ? 1 : -1;
      for (const s of MOTES) {
        const u = (s.x + (still ? 0 : t * 0.006 * (1 + s.r))) % 1;
        const w = spread(u) * L;
        const k = Math.min(1, u * 6) * (1 - u) * (1 - s.y * s.y);
        cx.fillStyle = rgb(
          [255, 236, 196],
          B * Math.abs(c) * k * (0.25 + 0.45 * Math.sin(t * 0.7 + s.phase) ** 2),
        );
        cx.beginPath();
        cx.arc(cur.lx + dir * u * L, cur.ly + s.y * w + Math.sin(t * 0.4 + s.phase) * 3, s.r, 0, 7);
        cx.fill();
      }
    }
    for (const s of story.sparks) {
      const p = (t - s.at) / 1.3;
      const e = 1 - (1 - p) ** 3;
      const x = cur.lx + Math.cos(s.angle) * s.far * e * U;
      const y = cur.ly + (Math.sin(s.angle) * s.far * e + 5 * p * p) * U;
      cx.fillStyle = rgb(HOT, 1 - p * p);
      cx.fillRect(x - 0.35 * U, y - 0.35 * U, 0.7 * U, 0.7 * U);
    }

    this.daybreak(view, story, m);
  }

  private beam(
    x: number,
    y: number,
    dir: number,
    length: number,
    alpha: number,
    tilt: number,
    tall = 1,
  ): void {
    if (alpha < 0.01 || length < 2) return;
    const { cx } = this;
    cx.save();
    // It starts on a whole pixel, as a picture on the page does (the loading screen's beam).
    // Half a pixel is a column of its own brightness beside the lamp.
    cx.translate(Math.round(x * this.density) / this.density, y);
    cx.rotate(tilt * dir);
    cx.scale((dir * length) / BEAM_W, (length / BEAM_W) * tall);
    cx.globalAlpha = alpha;
    cx.drawImage(this.beamPic, 0, -BEAM_H / 2);
    cx.restore();
  }

  /** The fine lines above the water, as in an engraving, and the coast with its far lighthouses. */
  private farCoast(view: View, story: Story, scene: Scene, n: number, air: number): void {
    const { cx } = this;
    const { W, H, wide } = view;
    const { cur } = story;
    const hor = cur.hor;
    cx.lineWidth = 1;
    for (let i = 1; i < 9; i++) {
      const y = Math.round(hor - i * i * 1.25 * cur.coast - i * 3) + 0.5;
      cx.strokeStyle = rgb(INK, 0.17 * n * (1 - i / 10) * air);
      cx.beginPath();
      cx.moveTo(0, y);
      cx.lineTo(W, y);
      cx.stroke();
    }
    const K = (cur.coast * (wide ? H * 0.56 : H * 0.42)) / 100;
    const X = (v: number) => cur.lx + v * K;
    const x0 = -92;
    const rise = (v: number) => K * smooth((v - x0) / 120);
    const alpha = n * n * clamp(cur.far) * air;
    cx.fillStyle = rgb(LAND);
    cx.globalAlpha = alpha;
    cx.strokeStyle = rgb(INK, 0.5);
    cx.lineWidth = 1.1;
    cx.beginPath();
    cx.moveTo(X(x0), hor);
    for (let v = x0; v <= 260; v += 4)
      cx.lineTo(
        X(v),
        hor - rise(v) * (3.2 + 1.5 * Math.sin(v * 0.13) + 1.1 * Math.sin(v * 0.31 + 2)),
      );
    cx.stroke();
    cx.lineTo(X(260), hor + 2);
    cx.lineTo(X(x0), hor + 2);
    cx.fill();
    const blocked = wide ? [scene.button, scene.text] : [];
    for (const [v, h, lit] of [
      [-67, 9, cur.f0],
      [-50, 13.5, cur.f1],
      [-29, 21, cur.f2],
    ] as const)
      this.farLighthouse(X(v), hor - rise(v) * 2.2 + 0.5, h * K, lit, alpha, blocked);
    cx.globalAlpha = 1;
  }

  /** A far lighthouse: the same silhouette, a few pixels high. */
  private farLighthouse(
    x: number,
    y: number,
    h: number,
    lit: number,
    alpha: number,
    blocked: Rect[],
  ): void {
    const { cx } = this;
    const u = h / 72;
    // Never cut by the edge of the screen, and never under the button or the text.
    let a = smooth((x - 7.6 * u) / 6);
    for (const b of blocked)
      a *= smooth((Math.max(b[0] - x - 8 * u, x - 8 * u - b[2], y - 70 * u - b[3]) - 8) / 3);
    if (a < 0.01) return;
    cx.globalAlpha = alpha * a;
    cx.fillStyle = rgb([112, 92, 74]);
    cx.beginPath();
    cx.moveTo(x - 7.6 * u, y);
    cx.lineTo(x - 5 * u, y - 44 * u);
    cx.lineTo(x + 5 * u, y - 44 * u);
    cx.lineTo(x + 7.6 * u, y);
    cx.fill();
    cx.fillRect(x - 7.5 * u, y - 47 * u, 15 * u, 4 * u);
    cx.beginPath();
    cx.moveTo(x - 6 * u, y - 59 * u);
    cx.quadraticCurveTo(x - 5 * u, y - 66 * u, x, y - 69 * u);
    cx.quadraticCurveTo(x + 5 * u, y - 66 * u, x + 6 * u, y - 59 * u);
    cx.fill();
    cx.fillStyle = rgb([196, 176, 150]);
    cx.fillRect(x - 5.9 * u, y - 34 * u, 11.8 * u, 8 * u);
    cx.fillRect(x - 6.7 * u, y - 18 * u, 13.4 * u, 8 * u);
    cx.fillStyle = rgb(mix([58, 47, 38], HOT, lit));
    cx.fillRect(x - 4.6 * u, y - 59 * u, 9.2 * u, 12 * u);
    if (lit > 0.02) {
      this.beam(x, y - 53 * u, -1, h * 2.1, 0.75 * lit, 0);
      this.beam(x, y - 53 * u, 1, h * 1.2, 0.4 * lit, 0);
    }
  }

  private waves(
    view: View,
    story: Story,
    base: number,
    n: number,
    up: number,
    lit: number,
    across: number,
  ): void {
    const { cx } = this;
    const { W, H, still } = view;
    const { cur } = story;
    // With reduced motion the waves stand still, whatever moment is drawn.
    const time = still ? 0 : story.now;
    const hor = cur.hor;
    // From high up the waves are fainter and smaller, and lie closer together.
    const high = 1 - 0.6 * clamp((base - 0.1 * H - hor) / H);
    const wee = 1 - 0.45 * up;
    const tone = (v: number) => rgb(mix(INK, HOT, clamp(v * 1.3)), (0.42 + 0.5 * v) * n * high);
    const g = cx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, tone(across < 0 ? lit : 0.22 * lit));
    g.addColorStop(clamp(cur.lx / W), tone(lit));
    g.addColorStop(1, tone(across > 0 ? lit * 0.85 : 0.22 * lit));
    cx.strokeStyle = lit > 0.02 ? g : tone(0);
    const N = 17;
    const D = H * 1.03 - hor;
    for (let i = 1; i <= N; i++) {
      const q = i / N;
      const y = hor + D * Math.pow(q, 1.7 - 0.45 * up);
      const amp = (0.4 + 3.4 * q) * wee;
      const wl = (24 + 78 * q) * wee;
      const speed = 0.3 + 0.4 * q;
      const phase = i * 2.4;
      cx.lineWidth = 0.9 + 0.8 * q;
      cx.setLineDash([wl * (1 + (i % 3) * 0.45), wl * (0.4 + (i % 4) * 0.24)]);
      cx.lineDashOffset = -time * 7 * speed * (i % 2 ? 1 : -1) - i * 31;
      cx.beginPath();
      for (let x = -10; x <= W + 16; x += 9) {
        const v =
          y +
          amp *
            (0.6 * Math.sin((x / wl) * 6.28 + phase + time * speed * 1.5) +
              0.4 * Math.sin((x / wl) * 2.3 - phase + time * speed));
        if (x < 0) cx.moveTo(x, v);
        else cx.lineTo(x, v);
      }
      cx.stroke();
    }
    cx.setLineDash([]);
  }

  /** No waves behind the text. */
  private clearText({ W, H }: View, free: Free, hor: number, water: string): void {
    if (hor >= free.low) return;
    const { cx } = this;
    const c = free.picture;
    if (free.tone !== water) {
      free.tone = water;
      const g = c.getContext("2d")!;
      g.globalCompositeOperation = "source-in";
      g.fillStyle = water;
      g.fillRect(0, 0, c.width, c.height);
    }
    const x = Math.min(c.width, Math.ceil(free.right / 4));
    const y = Math.min(c.height, Math.ceil(free.low / 4));
    cx.save();
    cx.beginPath();
    cx.rect(0, Math.max(0, hor + 1), W, H);
    cx.clip();
    cx.drawImage(c, 0, 0, x, y, 0, 0, (x * W) / c.width, (y * H) / c.height);
    cx.restore();
  }

  private wake(story: Story, m: Moment, n: number): void {
    const v = clamp((story.vel.bo * m.unit) / 60, -1, 1);
    if (Math.abs(v) <= 0.04) return;
    const { cx } = this;
    const s = m.shipScale;
    cx.strokeStyle = rgb(INK, 0.6 * Math.abs(v) * clamp(story.cur.ba) * n);
    for (let i = 0; i < 3; i++) {
      const x = m.shipX - Math.sign(v) * (20 + i * 9) * s;
      const y = m.shipY + (i - 0.4) * 3 * s;
      cx.beginPath();
      cx.moveTo(x, y);
      cx.lineTo(x - v * (16 + i * 8) * s, y);
      cx.stroke();
    }
  }

  /**
   * The first lines of the coast, seen while the view rises. They hang on the first lighthouse, lie
   * flat under the horizon at first, and end where the day's map has them.
   */
  private coast({ W, H }: View, story: Story, scene: Scene, alpha: number, base: number): void {
    const { cx } = this;
    const { cur } = story;
    const { nl, lk } = this.coastPaths;
    const { poses } = scene;
    const k = poses.kk * Math.exp(cur.z - poses[3].z);
    const flat = Math.min(1, ((base - cur.hor) * 0.94) / (MAP_FOOT * k));
    cx.save();
    cx.beginPath();
    cx.rect(0, Math.max(0, cur.hor + 2), W, H);
    cx.clip();
    cx.globalAlpha = alpha;
    cx.translate(cur.lx - MAP.a1[0] * k, base - MAP_FOOT * k * flat);
    cx.scale(k, k * flat);
    cx.lineJoin = "round";
    cx.lineWidth = 1.3 / k;
    cx.fillStyle = rgb(SHORE);
    cx.strokeStyle = rgb(INK, 0.75);
    cx.fill(nl);
    cx.stroke(nl);
    cx.fillStyle = rgb(SEA);
    cx.fill(lk, "evenodd");
    cx.stroke(lk);
    cx.restore();
  }

  /** Once the camera is still, the light opens from the lamp and the coast lies in the day. */
  private daybreak({ W, H, dark }: View, { cur }: Story, { day, reach }: Moment): void {
    if (day <= 0.002) return;
    const { cx } = this;
    const circle = () => {
      cx.beginPath();
      cx.arc(cur.lx, cur.ly, reach * day, 0, 7);
    };
    cx.save();
    circle();
    cx.clip();
    cx.drawImage(this.dayPic, 0, 0, W, H);
    cx.restore();
    if (day < 0.995) {
      cx.lineWidth = 3;
      cx.strokeStyle = rgb(HOT, (1 - day * day) * (dark ? 0.5 : 1));
      circle();
      cx.stroke();
    }
  }
}
