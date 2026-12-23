import type { Key, Pose, Poses } from "./poses.js";

/**
 * The intro's story, without a page: which step it is, where everything moves, and when the
 * lamps, the ivy and the rust go. Every value is a spring that runs to where the step wants it,
 * from where it is and at the speed it has, so a tap in the middle of a move turns it and it never
 * jumps. `tick` moves the clock, so a story that nobody sees waits.
 */

export type Step = 0 | 1 | 2 | 3;
type Values = Record<Key, number>;
type CameraKey = "lx" | "ly" | "z" | "hor" | "bo" | "up";

/** A spark of the lamp: when it starts, its direction and how far it flies. */
export interface Spark {
  at: number;
  angle: number;
  far: number;
}

/** How fast each spring is. A move takes about a second; `th`, the turn of the light, is slow. */
const CAMERA = 8;
const SPEED: Values = {
  lx: CAMERA,
  ly: CAMERA,
  z: CAMERA,
  hor: CAMERA,
  night: CAMERA,
  stars: CAMERA,
  coast: CAMERA,
  bo: CAMERA,
  up: CAMERA,
  ba: 10,
  far: 12,
  beam: 7,
  back: 5,
  th: 2.5,
  f0: 13,
  f1: 13,
  f2: 13,
  bl: 8,
  fl: 9,
  day: 6.5,
};
const KEYS = Object.keys(SPEED) as Key[];
/** These start at once. The others start softly. */
const DIRECT: ReadonlySet<Key> = new Set<Key>([
  "beam",
  "f0",
  "f1",
  "f2",
  "bl",
  "back",
  "far",
  "fl",
  "day",
]);
const CAMERA_KEYS: readonly CameraKey[] = ["lx", "ly", "z", "hor", "bo", "up"];
const isCamera = (k: Key): k is CameraKey => (CAMERA_KEYS as readonly Key[]).includes(k);

/** The seconds of the rise to the map. */
const RISE = 1.12;
/** The rise runs over the root of the size, which keeps the speed on the screen even. */
const root = (z: number) => Math.exp(z / 2);

const OVERGROWN = "mist";
const LIT = "mist glass light";
const CLEAN = "mist ivy moss rust glass light";

const zeros = () => Object.fromEntries(KEYS.map((k) => [k, 0])) as Values;

export class Story {
  readonly cur: Values = zeros();
  readonly vel: Values = zeros();
  private readonly aim = zeros();
  /** Where the spring is pulled to. It follows `aim` slowly, so a move starts gently. */
  private readonly soft = zeros();

  /** With reduced motion every step is at its end at once. */
  still: boolean;
  step: Step = 0;
  /** The step before this one. */
  from: Step = 0;
  /** The lamp was lit at step 2. */
  lamp = false;
  /** The day has opened far enough for the route to draw itself. */
  near = false;
  /** The ship has become the dot "You". */
  landed = false;
  /** The story's clock, in seconds. */
  now = 0;
  sparks: Spark[] = [];

  /** The tower: the layers of the weather that are gone, its lamp, and the light in its rooms. */
  away = CLEAN;
  lit = false;
  door = false;
  window = false;

  private places: Poses | null = null;
  private timers: { at: number; run: () => void }[] = [];
  private rise: { t: number; from: Record<CameraKey, [place: number, speed: number]> } | null =
    null;
  /** The light has passed the tower, so its layers go one after another. */
  private repairing = false;

  constructor(o: { still: boolean }) {
    this.still = o.still;
    this.go(0);
  }

  /** Nothing changes any more until the next step. */
  get idle(): boolean {
    if (this.still) return !this.timers.length;
    return this.landed && this.cur.day > 0.9999 && this.cur.beam < 0.001;
  }

  /** New places, after the page got another size. Everything stands at its end at once. */
  place(p: Poses): void {
    this.places = p;
    this.to(this.target(this.step));
    this.snap();
    this.land();
  }

  go(step: Step): void {
    const was = this.step;
    this.timers = [];
    if (step !== 3) this.rise = null;
    else if (was !== 3 && this.places) this.startRise();
    this.step = step;
    this.from = was;
    this.lamp = this.near = this.landed = this.repairing = false;
    if (this.places) this.to(this.target(step));
    this.to({ fl: 0, day: 0, far: step < 3 && was !== 3 ? 1 : 0 });
    if (was === 3 && step < 3) this.later(950, () => this.to({ far: 1 }));
    if (step !== 0) this.to({ f0: 0, f1: 0, f2: 0, back: 0, bl: 1 });
    if (step < 2) this.rooms(false, false);
    switch (step) {
      case 0:
        this.away = CLEAN;
        this.lit = false;
        this.to({ beam: 0, back: 0, th: 0, f0: 1, f1: 1, f2: 1, bl: 1 });
        this.snap();
        this.later(1100, () => {
          this.lit = true;
          this.to({ beam: 1 });
        });
        break;
      case 1:
        if (was === 0) this.nightFalls();
        else {
          this.lit = false;
          this.away = OVERGROWN;
          this.to({ beam: 0 });
        }
        break;
      case 2:
        this.away = OVERGROWN;
        this.lit = false;
        this.to({ beam: 0 });
        this.later(700, () => {
          this.rooms(true, false);
          this.to({ bl: 0 });
        });
        this.later(1000, () => this.rooms(true, true));
        break;
      case 3:
        // The lamp stays lit until the day is there.
        this.away = CLEAN;
        this.lit = true;
        this.to({ beam: 1, back: 1, bl: 0, th: 0 });
        this.rooms(false, false);
        break;
    }
    if (this.still) this.settle();
  }

  /** The lamp is lit, and its light turns once through the viewer. */
  ignite(): void {
    if (this.step !== 2 || this.lamp) return;
    this.lamp = true;
    this.timers = [];
    this.rooms(true, true);
    this.lit = true;
    this.away = LIT;
    if (!this.still) {
      this.cur.th = this.soft.th = -Math.PI * 0.97;
      // A light that is still going out would flip to the other side, so it starts from dark.
      this.vel.th = this.cur.beam = this.vel.beam = 0;
      this.sparks = [-2.6, -2.05, -1.5, -0.95, -0.4].map((angle, i) => ({
        at: this.now + i * 0.04,
        angle,
        far: 9 + (i % 2) * 4,
      }));
    }
    this.to({ beam: 1, back: 1, th: 0, bl: 0, fl: 1 });
    if (this.still) this.settle();
  }

  /** One tap on the button. "leave" when the story is over. */
  next(): "leave" | null {
    if (this.step === 2 && !this.lamp) this.ignite();
    else if (this.step === 3) return "leave";
    else this.go((this.step + 1) as Step);
    return null;
  }

  /** One step back. False at the first two steps, where there is nothing to go back to. */
  back(): boolean {
    if (this.step < 2) return false;
    this.go((this.step - 1) as Step);
    return true;
  }

  /** Everything that this step still has to do is done at once. */
  settle(): void {
    for (const t of this.timers.splice(0)) t.run();
    if (this.step === 3 && this.places) this.to({ day: 1 });
    this.snap();
    this.repair();
    for (const t of this.timers.splice(0)) t.run();
    this.land();
    this.snap();
  }

  tick(dt: number): void {
    this.now += dt;
    const due = this.timers.filter((t) => t.at <= this.now);
    if (due.length) {
      this.timers = this.timers.filter((t) => t.at > this.now);
      for (const t of due) t.run();
    }
    if (this.still) this.snap();
    else this.move(dt);
    this.sparks = this.sparks.filter((s) => this.now - s.at < 1.3);
    this.repair();
    this.land();
  }

  private move(dt: number): void {
    // Going back, the day closes before the camera moves, so the map never lies over the scene.
    const hold = this.step !== 3 && this.cur.day > 0.025;
    const rising = this.rise !== null;
    if (rising) this.moveRise(dt);
    const { cur, vel, soft, aim } = this;
    for (const k of KEYS) {
      if (isCamera(k)) {
        if (rising) continue;
        if (hold) {
          vel[k] = 0;
          soft[k] = cur[k];
          continue;
        }
      }
      const w = SPEED[k] * this.pace(k);
      soft[k] = DIRECT.has(k) ? aim[k] : soft[k] + (aim[k] - soft[k]) * (1 - Math.exp(-w * dt));
      // A critically damped spring, exact for any length of a frame.
      const x = cur[k] - soft[k];
      const b = vel[k] + w * x;
      const e = Math.exp(-w * dt);
      cur[k] = soft[k] + (x + b * dt) * e;
      vel[k] = (vel[k] - w * b * dt) * e;
    }
  }

  /** The ship sails in slowly at the start, and the day closes faster than it opens. */
  private pace(k: Key): number {
    if (k === "bo") return this.step === 1 && this.from === 0 ? 0.5 : 1;
    if (k === "day") return this.step !== 3 ? 2 : 1;
    return 1;
  }

  /**
   * The rise to the map is the longest way of all, so it has a time and is no spring. It starts at
   * the place and the speed that the camera has, and ends at rest.
   */
  private startRise(): void {
    const { cur, vel } = this;
    const from = Object.fromEntries(
      CAMERA_KEYS.map((k) => [
        k,
        k === "z" ? [root(cur.z), (vel.z * root(cur.z)) / 2] : [cur[k], vel[k]],
      ]),
    ) as Record<CameraKey, [number, number]>;
    this.rise = { t: 0, from };
  }

  private moveRise(dt: number): void {
    const rise = this.rise!;
    rise.t += dt;
    const q = Math.min(1, rise.t / RISE);
    for (const k of CAMERA_KEYS) {
      const [x0, v0] = rise.from[k];
      const V = v0 * RISE;
      const D = (k === "z" ? root(this.aim.z) : this.aim[k]) - x0;
      let x =
        x0 +
        V * q +
        (10 * D - 6 * V) * q ** 3 +
        (8 * V - 15 * D) * q ** 4 +
        (6 * D - 3 * V) * q ** 5;
      let v =
        (V + (30 * D - 18 * V) * q ** 2 + (32 * V - 60 * D) * q ** 3 + (30 * D - 15 * V) * q ** 4) /
        RISE;
      if (k === "z") {
        x = Math.max(0.02, x);
        v = (2 * v) / x;
        x = 2 * Math.log(x);
      }
      this.cur[k] = this.soft[k] = x;
      this.vel[k] = v;
    }
    if (q === 1) this.rise = null;
  }

  /** Night falls while the camera moves, and the lamps go out one by one, the farthest first. */
  private nightFalls(): void {
    this.lit = true;
    this.to({ beam: 1, f0: 1, f1: 1, f2: 1, bo: this.places?.[0].bo ?? 0 });
    this.later(350, () => {
      if (this.places) this.to({ bo: this.places[1].bo });
    });
    const lamps = [
      ["f0", 700],
      ["f1", 1450],
      ["f2", 2200],
      ["beam", 3200],
    ] as const;
    // Each fades and flares up once more.
    for (const [k, at] of lamps) {
      this.later(at, () => this.to({ [k]: 0.3 }));
      this.later(at + 260, () => this.to({ [k]: 0.62 }));
      this.later(at + 360, () => this.to({ [k]: 0 }));
    }
    this.later(3560, () => {
      this.lit = false;
    });
    this.later(3900, () => {
      this.away = OVERGROWN;
    });
  }

  /** When the light passes the tower, the ivy, the moss and the rust go, slower than the light. */
  private repair(): void {
    if (this.step !== 2 || !this.places || !this.lamp || this.repairing || this.cur.th <= -1.75)
      return;
    this.repairing = true;
    let away = LIT;
    ["ivy", "moss", "rust"].forEach((layer, i) =>
      this.later(i * 1000, () => {
        away += ` ${layer}`;
        this.away = i === 2 ? CLEAN : away;
      }),
    );
  }

  /** The day opens when the camera has arrived over the map, and then the route draws itself. */
  private land(): void {
    if (this.step !== 3 || !this.places) return;
    const { cur } = this;
    const end = this.places[3];
    const off = Math.abs(cur.z - end.z);
    if (off < 0.06 && Math.hypot(cur.lx - end.lx, cur.ly - end.ly) < 4) this.to({ day: 1 });
    if (!this.near && cur.day > 0.75) {
      this.near = true;
      this.to({ beam: 0 }); // the map has its own beam for the lamp that was lit
    }
    if (!this.landed && cur.day > 0.985 && off < 0.004) this.landed = true;
  }

  private target(step: Step): Pose & { night: number } {
    const { lx, ly, z, hor, stars, coast, bo, up, ba } = this.places![step];
    return { lx, ly, z, hor, stars, coast, bo, up, ba, night: step === 0 ? 0 : 1 };
  }

  private to(values: Partial<Values>): void {
    Object.assign(this.aim, values);
  }

  private snap(): void {
    this.rise = null;
    for (const k of KEYS) {
      this.cur[k] = this.soft[k] = this.aim[k];
      this.vel[k] = 0;
    }
  }

  private later(ms: number, run: () => void): void {
    if (this.still) run();
    else this.timers.push({ at: this.now + ms / 1000, run });
  }

  private rooms(door: boolean, window: boolean): void {
    this.door = door;
    this.window = window;
  }
}
