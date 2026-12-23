import { describe, expect, it } from "vitest";
import fixture from "./story.fixture.json";
import { poses, type Box, type Key, type Poses } from "./poses.js";
import { Story } from "./story.js";

/** One frame of the reference: the mock's page was stepped by hand at this pace. */
const TICK = 1 / 60;
type Call = "next" | "back" | "ignite" | null;

const KEYS = fixture.keys as Key[];
const places = fixture.sizes.map((s) => poses(s.box as Box));
const phone = places[0]!;

const rounded = (v: unknown): unknown =>
  typeof v === "number"
    ? +v.toFixed(4)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rounded(x)]))
      : v;

function start(p: Poses = phone, still = false): Story {
  const s = new Story({ still });
  s.place(p);
  return s;
}
/** Runs the story for `seconds` and calls `each` after every tick with the time since the start. */
function run(s: Story, seconds: number, each?: (t: number) => void) {
  for (let i = 1; i <= Math.round(seconds * 60); i++) {
    s.tick(TICK);
    each?.(i * TICK);
  }
}
/** The story at a step, everything at rest. */
function at(step: 0 | 1 | 2 | 3, p: Poses = phone, still = false): Story {
  const s = start(p, still);
  for (let n = 1; n <= step; n++) {
    s.go(n as 1 | 2 | 3);
    run(s, 6);
  }
  return s;
}

describe("the places", () => {
  it.each(fixture.sizes)("the places of $name", (s) => {
    expect(rounded(poses(s.box as Box))).toEqual(s.poses);
  });
  it("a narrow phone has no room for the names of the towns", () => {
    const box = { W: 320, H: 568, wide: false, M: 24, end: { 1: 177, 2: 282, 3: 247 }, by: 490 };
    expect(poses(box).names).toBe(false);
    expect(phone.names).toBe(true);
  });
  it("the names of the towns come from 350 px", () => {
    const box = { H: 700, wide: false, M: 24, end: { 1: 177, 2: 282, 3: 247 }, by: 620 };
    expect(poses({ ...box, W: 349 }).names).toBe(false);
    expect(poses({ ...box, W: 350 }).names).toBe(true);
  });
});

describe("the moves", () => {
  it.each(fixture.runs)("$name moves as in the mock", (r) => {
    const s = start(places[r.size]);
    const play = (call: Call, ticks: number, each?: (i: number) => void) => {
      if (call) s[call]();
      for (let i = 1; i <= ticks; i++) {
        if (!s.idle) s.tick(TICK); // the mock asks for no frames either when all is done
        each?.(i);
      }
    };
    for (const [call, ticks] of r.before) play(call as Call, ticks as number);
    play(r.call as Call, r.cur.length * 6, (i) => {
      if (i % 6) return;
      const want = r.cur[i / 6 - 1]!;
      KEYS.forEach((k, n) => {
        const off = Math.abs(s.cur[k] - want[n]!);
        const most = k === "lx" || k === "ly" || k === "hor" ? 0.05 : 0.001;
        expect(off, `${k} after ${i} ticks: ${s.cur[k]}, the mock has ${want[n]}`).toBeLessThan(
          most,
        );
      });
    });
  });

  // The lights are left out: they start at once and at full strength by design, and the light's
  // turn is put at its beginning while the lamp is still dark.
  const MOVING: Key[] = ["lx", "ly", "z", "hor", "night", "stars", "coast", "bo", "up"];
  const TAPS: [string, 0 | 1 | 2 | 3, number, Call, number, Call][] = [
    ["0 to 1, then on", 0, 0, "next", 0.4, "next"],
    ["1 to 2, then the lamp", 1, 0, "next", 0.4, "next"],
    ["1 to 2, then back", 1, 0, "next", 0.4, "back"],
    ["2 to 3, then back", 2, 1, "next", 0.4, "back"],
    ["2 to 1, then on", 2, 0, "back", 0.4, "next"],
    ["3 to 2, then back", 3, 0, "back", 0.7, "back"],
  ];
  it.each(TAPS)("a tap halfway a move does not jump: %s", (_, step, lamp, call, wait, tap) => {
    for (const p of places) {
      const s = at(step, p);
      if (lamp) {
        s.ignite();
        run(s, 4);
      }
      s[call!]();
      run(s, wait);
      const was = { ...s.cur };
      s.tick(TICK);
      const mid = { ...s.cur };
      s[tap!]();
      for (const k of MOVING) expect(s.cur[k], k).toBe(mid[k]);
      s.tick(TICK);
      for (const k of MOVING) {
        // A value that stood still may begin to move. On its first way in the ship sails at half
        // its speed, and a tap there gives it the full speed: 2 px more in a frame, as in the mock.
        const before = Math.abs(mid[k] - was[k]);
        const begin = k === "bo" ? (step === 0 ? 0.4 : 0.1) : 0.02;
        expect(Math.abs(s.cur[k] - mid[k]), k).toBeLessThanOrEqual(before * 1.1 + begin);
      }
    }
  });

  it("back from the map: the day closes before the camera moves", () => {
    const s = at(3);
    expect(s.cur.day).toBeGreaterThan(0.99);
    const { ly } = s.cur;
    s.back();
    let closed = 0;
    run(s, 3, (t) => {
      if (s.cur.day > 0.05) expect(s.cur.ly).toBe(ly);
      else closed ||= t;
    });
    expect(closed).toBeGreaterThan(0.1);
    expect(closed).toBeLessThan(0.6);
    expect(Math.abs(s.cur.ly - phone[2].ly)).toBeLessThan(0.5);
  });
});

describe("the story", () => {
  it("the lights go out from far to near", () => {
    const s = at(0);
    s.go(1);
    const out: Partial<Record<Key, number>> = {};
    run(s, 5, (t) => {
      for (const k of ["f0", "f1", "f2", "beam"] as const) if (s.cur[k] >= 0.1) out[k] = t;
    });
    const order = [out.f0!, out.f1!, out.f2!, out.beam!];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(4);
    expect(out.beam).toBeGreaterThan(3.5);
    expect(out.beam).toBeLessThan(4.2);
    expect(s.lit).toBe(false);
  });

  it("still: every step is at its end after one tick, and nothing changes after that", () => {
    const steps: ((s: Story) => void)[] = [
      () => {},
      (s) => s.go(1),
      (s) => s.go(2),
      (s) => s.ignite(),
      (s) => s.go(3),
      (s) => s.back(),
    ];
    const moving = start();
    const still = start(phone, true);
    const seen = (s: Story) => ({
      cur: rounded(
        Object.fromEntries(KEYS.map((k) => [k, Math.abs(s.cur[k]) < 1e-3 ? 0 : s.cur[k]])),
      ),
      tower: [s.away, s.lit, s.door, s.window],
      at: [s.step, s.lamp, s.near, s.landed],
    });
    for (const step of steps) {
      step(moving);
      run(moving, 12);
      step(still);
      still.tick(TICK);
      const end = seen(still);
      expect(still.idle).toBe(true);
      run(still, 5);
      expect(seen(still)).toEqual(end);
      expect(end.tower).toEqual(seen(moving).tower);
      expect(end.at).toEqual(seen(moving).at);
      for (const k of KEYS) expect(still.cur[k], k).toBeCloseTo(moving.cur[k], 2);
    }
  });

  it("next at the lamp lights it, then goes on; next at the map leaves", () => {
    const s = start();
    expect(s.next()).toBeNull();
    expect(s.step).toBe(1);
    expect(s.next()).toBeNull();
    expect([s.step, s.lamp]).toEqual([2, false]);
    expect(s.next()).toBeNull();
    expect([s.step, s.lamp]).toEqual([2, true]);
    expect(s.next()).toBeNull();
    expect(s.step).toBe(3);
    expect(s.next()).toBe("leave");
    expect(s.step).toBe(3);
  });

  it("back goes one step back, and does nothing at the first two", () => {
    const s = at(3);
    expect(s.back()).toBe(true);
    expect([s.step, s.lamp]).toEqual([2, false]);
    expect(s.back()).toBe(true);
    expect(s.step).toBe(1);
    expect(s.back()).toBe(false);
    expect(s.step).toBe(1);
    expect(start().back()).toBe(false);
  });

  it("the lamp takes the ivy, the moss and the rust away one after another", () => {
    const s = at(2);
    expect(s.away).toBe("mist");
    s.ignite();
    const when: Record<string, number> = {};
    run(s, 4, (t) => {
      for (const l of s.away.split(" ")) when[l] ??= t;
    });
    expect(when["ivy"]).toBeGreaterThan(0.8);
    expect(when["moss"]! - when["ivy"]!).toBeCloseTo(1, 1);
    expect(when["rust"]! - when["moss"]!).toBeCloseTo(1, 1);
  });

  it("at three quick taps the light starts from dark", () => {
    const s = at(0);
    s.next();
    run(s, 0.3);
    s.next();
    run(s, 0.3);
    expect(s.cur.beam).toBeGreaterThan(0.1);
    s.next();
    expect([s.lamp, s.cur.beam, s.vel.beam]).toEqual([true, 0, 0]);
  });

  it("the lamp throws five sparks, which live 1.3 s", () => {
    const s = at(2);
    const start = s.now;
    s.ignite();
    expect(s.sparks.map((k) => [k.angle, k.far, +(k.at - start).toFixed(2)])).toEqual([
      [-2.6, 9, 0],
      [-2.05, 13, 0.04],
      [-1.5, 9, 0.08],
      [-0.95, 13, 0.12],
      [-0.4, 9, 0.16],
    ]);
    run(s, 1.25);
    expect(s.sparks).toHaveLength(5);
    run(s, 0.3);
    expect(s.sparks).toHaveLength(0);
  });

  it("the ship becomes You when the day has opened over the coast", () => {
    const s = at(2);
    s.go(3);
    const when: Partial<Record<"near" | "landed", number>> = {};
    run(s, 4, (t) => {
      if (s.near) when.near ??= t;
      if (s.landed) when.landed ??= t;
    });
    expect(when.near).toBeGreaterThan(1);
    expect(when.landed).toBeGreaterThan(when.near!);
    expect(when.landed).toBeLessThan(2.2);
    expect(s.idle).toBe(true);
  });

  it("other places keep the step, the lamp and what is repaired", () => {
    const s = at(2);
    s.ignite();
    run(s, 2.5);
    const before = [s.step, s.lamp, s.away, s.door, s.window];
    s.place(places[2]!);
    expect([s.step, s.lamp, s.away, s.door, s.window]).toEqual(before);
    expect(s.cur.lx).toBe(places[2]![2].lx);
    run(s, 3);
    expect(s.away).toContain("rust");
  });
});
