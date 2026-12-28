/**
 * The light after flashcards or a lesson (the mock's motion rows R5 to R7, R18 to R20): it reaches the part
 * of the day that was done, the lines of the card change when it lands, and the last one turns it once.
 * The page is in its last state from the start, and all of this lies over it, so that nothing
 * under a finger moves and a tap can end it at any moment.
 */
import { MOTION } from "@app/ui";
import type { TodayView } from "../../services/types.js";
import { piecesOf } from "../../todayText.js";
import { lastAnswered, lastFinished } from "../lessonToday.js";
import { beamChange, segmentOf, segmentsDone } from "./Beam.js";

const SHOWN = "vuurtoren.beam";

/** What Today showed last in this tab: the study day, and how many of the beam's segments were done. */
interface Shown {
  day: number;
  done: number;
}

function readShown(): Shown | null {
  try {
    const at = JSON.parse(sessionStorage.getItem(SHOWN) ?? "null") as Partial<Shown> | null;
    return typeof at?.day === "number" && typeof at.done === "number" ? (at as Shown) : null;
  } catch {
    // Blocked or broken: nothing plays.
    return null;
  }
}

export function writeShown(shown: Shown): void {
  try {
    sessionStorage.setItem(SHOWN, JSON.stringify(shown));
  } catch {
    // Blocked storage: nothing plays.
  }
}

/** The segments of the beam that are done, a part of one too. Null while that is not known. */
export const partsDone = ({ counting, parts }: TodayView): number | null =>
  counting ? null : segmentsDone(parts);

export interface Play {
  from: number;
  to: number;
  last: boolean;
}

/**
 * What there is to play: the flashcards or a lesson of the day that ended in this tab, on the day
 * that was shown before it. It has to be in a segment that came since: another device can do some
 * too. Flashcards that were stopped before their end play up to where the beam is, and only when a
 * layer went since (`repaired`).
 */
export function playOf(view: TodayView | null, repaired: boolean): Play | null {
  const lesson = lastFinished();
  const at = lesson ? lesson.at : lastAnswered();
  const to = view && partsDone(view);
  if (at === null || !view || to === null) return null;
  const { day, dayEnd } = view.plan;
  const shown = readShown();
  if (shown?.day !== day || at < day || at >= dayEnd) return null;
  const change = beamChange(shown.done, to, piecesOf(view.parts).length);
  if (lesson) {
    const segment = segmentOf(view.parts, lesson.index);
    if (segment <= Math.floor(shown.done) || segment > Math.floor(to)) return null;
    if (change === "none") return null;
  } else if (!repaired || to <= shown.done) return null;
  return { from: shown.done, to, last: change === "lit" };
}

/** The points of the flicker, [ms, light], for each stage of the weather; the first is steady. */
const FLICKER: readonly { dur: number; light: number; at: readonly [number, number][] }[] = [
  { dur: 500, light: 1, at: [] },
  {
    dur: 600,
    light: 0.9,
    at: [[0, 0.9], [230, 0.9], [300, 0.6], [350, 0.6], [440, 0.9], [480, 0.9], [600, 1]], // prettier-ignore
  },
  {
    dur: 720,
    light: 0.75,
    at: [[0, 0.75], [250, 0.75], [305, 0.25], [380, 0.25], [445, 0.75], [485, 0.75], [525, 0.45], [565, 0.45], [605, 0.75], [720, 1]], // prettier-ignore
  },
  {
    dur: 840,
    light: 0.6,
    at: [[0, 0.6], [280, 0.6], [345, 0.06], [475, 0.06], [550, 0.6], [585, 0.6], [625, 0.2], [670, 0.2], [725, 0.6], [840, 1]], // prettier-ignore
  },
];

const START = 150;
/** The piece fills this long behind the light. */
const LAG = 60;
/** Between two pieces, and all of them together at most. */
const STEP = 120;
const MOST = 900;
/** With less motion the piece fades in this long. */
const FADE = MOTION.base;

const stepOf = (pieces: number) =>
  pieces > 1 ? Math.min(STEP, (MOST - MOTION.reward - LAG) / (pieces - 1)) : 0;
const playedOf = ({ from, to }: Play) => Math.ceil(to) - Math.floor(from);

/** When the light has landed, and the weather and the lines change, ms. */
export const landOf = (play: Play, flicker: number, moves: boolean): number =>
  moves
    ? START + LAG + FLICKER[flicker]!.dur + (playedOf(play) - 1) * stepOf(playedOf(play))
    : FADE;

const share = (done: number, i: number) => Math.max(0, Math.min(1, done - i));

/** The lines of the card that change after flashcards or a lesson. */
const LINES = [".td-title", ".td-line", ".td-note"];
const COUNT = ".td-count > span";

/** The words of the card as they stand now, for the next time. */
export interface Words {
  day: number;
  /** How much of the day was done. */
  done: number;
  total: number;
  html: Map<string, string>;
  sun: string | null;
  /** The quiet way on under Continue reading, as it stood when the page was left. */
  read?: string | undefined;
}
const todaysSun = (card: Element) =>
  card.closest(".td-page")?.querySelector(".td-week svg > path:last-child") ?? null;

export function wordsOf(card: Element, view: TodayView): Words {
  const html = new Map<string, string>();
  for (const line of [...LINES, COUNT]) {
    const el = card.querySelector(line);
    if (!el || el.querySelector(".td-bar")) continue;
    const copy = el.cloneNode(true) as Element;
    for (const ghost of copy.querySelectorAll(".td-ghost")) ghost.remove();
    html.set(line, copy.innerHTML);
  }
  return {
    day: view.plan.day,
    done: view.progress.done,
    total: view.progress.total,
    html,
    sun: todaysSun(card)?.getAttribute("data-mark") ?? null,
  };
}

/** The filled way on under Continue reading, or the quiet one. */
const wayOn = (card: Element, filled: boolean) =>
  card
    .closest(".td-page")
    ?.querySelector<HTMLElement>(`.td-reading .cr-go.${filled ? "k-btn--primary" : "k-link"}`);
export const quietWayOn = (card: Element) => wayOn(card, false)?.outerHTML;

/** Continue reading fills this long after the light has landed, ms. */
const READ_LAG = 150;

const SPARKS = [[-21, -10, 0], [-6, -22, 30], [12, -17, 15], [22, -4, 45], [14, 12, 25]] as const; // prettier-ignore

/**
 * Plays it on the card. `flicker` is the stage of the weather that the repair was made in, `lamp`
 * says that the lamp comes on again with it, and `onEnd` comes when a tap ends it.
 */
export function playBeam(
  card: HTMLElement,
  play: Play,
  p: {
    moves: boolean;
    flicker: number;
    /** The light of the beam before. */
    light: number;
    lamp: boolean;
    old: Words | null;
    view: TodayView;
    onEnd: () => void;
  },
): void {
  const beam = card.querySelector<HTMLElement>(".td-beam");
  if (!beam || typeof beam.animate !== "function") return;
  const fills = [...beam.querySelectorAll<HTMLElement>(".td-beam-fill")];
  const changed = fills.flatMap((el, i) => {
    const [from, to] = [share(play.from, i), share(play.to, i)];
    return from === to ? [] : [{ el, from, to }];
  });
  if (changed.length === 0) return;
  const all: Animation[] = [];
  const extras: Element[] = [];
  const run = (el: Element, frames: Keyframe[], o: KeyframeAnimationOptions) =>
    all.push(el.animate(frames, { fill: "backwards", ...o }));
  const add = (into: Element, tag: string, className: string) => {
    const el = document.createElement(tag);
    el.className = className;
    el.setAttribute("inert", "");
    el.setAttribute("aria-hidden", "true");
    into.append(el);
    extras.push(el);
    return el;
  };

  const page = card.closest(".td-page");
  let rolling = 0;
  let restore = () => {};
  const listening = new AbortController();
  const clear = () => {
    listening.abort();
    cancelAnimationFrame(rolling);
    restore();
    for (const el of extras) el.remove();
    page?.removeAttribute("data-rises");
  };
  const end = () => {
    if (listening.signal.aborted) return;
    clear();
    for (const a of all) a.finish();
    p.onEnd();
    // The weather that left just now is gone too. The mist never ends, so only transitions.
    for (const a of card.getAnimations({ subtree: true }))
      if ("transitionProperty" in a) a.finish();
  };
  for (const name of ["pointerdown", "keydown"])
    addEventListener(name, end, { capture: true, signal: listening.signal });

  const land = landOf(play, p.flicker, p.moves);
  if (!p.moves) {
    for (const { el } of changed)
      run(el, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE, easing: MOTION.easeOut });
  } else {
    const { dur, light, at } = FLICKER[p.flicker]!;
    const step = stepOf(playedOf(play));
    const endOf = (done: number) =>
      fills.reduce((x, el, i) => {
        const piece = el.parentElement!;
        const f = share(done, i);
        return f > 0 ? piece.offsetLeft + piece.offsetWidth * f : x;
      }, 0);
    const begun = play.from > 0;
    const flickers = at.map(([t, opacity]) => ({ offset: t / dur, opacity }));
    changed.forEach(({ el, from, to }, k) =>
      run(el, [{ transform: `scaleX(${from})` }, { transform: `scaleX(${to})` }], {
        duration: dur,
        delay: START + LAG + k * step,
        easing: MOTION.easeFill,
      }),
    );
    const falters = { duration: dur, delay: START + LAG, easing: "linear" };
    if (flickers.length) run(changed.at(-1)!.el, flickers, falters);

    const fire = beam.querySelector(".td-lh-fire");
    const core = beam.querySelector(".td-lh-core");
    const cone = beam.querySelector(".td-beam-cone");
    if (cone) {
      const was = begun ? (26 + endOf(play.from)) / (26 + endOf(play.to)) : 0.05;
      const o = begun ? p.light : 0;
      const steady = flickers.length === 0;
      run(
        cone,
        [
          { transform: `scaleX(${was})`, ...(steady && { opacity: o }) },
          { transform: "scaleX(1)", ...(steady && { opacity: light }) },
        ],
        {
          duration: steady ? land - START - LAG : MOTION.reward,
          delay: START,
          easing: MOTION.easeFill,
        },
      );
      if (!steady)
        run(
          cone,
          [
            { offset: 0, opacity: o },
            { offset: LAG / dur, opacity: at[0]![1] },
            ...flickers.slice(1, -1),
            { offset: 1, opacity: light },
          ],
          falters,
        );
      if (play.last || p.lamp)
        run(
          cone,
          [
            { transform: "scaleY(1)" },
            { transform: "scaleY(0.12)", offset: 0.5 },
            { transform: "scaleY(1)" },
          ],
          { duration: 900, delay: land, easing: MOTION.easeInOut, fill: "none" },
        );
    }
    if (core && (play.last || p.lamp))
      run(
        core,
        [{ transform: "none" }, { transform: "scale(1.7)", offset: 0.5 }, { transform: "none" }],
        { duration: 900, delay: land, easing: MOTION.easeInOut, fill: "none" },
      );
    if (fire && flickers.length) {
      const dim = flickers.map(({ offset, opacity }) => ({ offset, opacity: 0.4 + 0.6 * opacity }));
      run(
        fire,
        begun
          ? dim
          : [{ offset: 0, opacity: 0 }, { ...dim[0]!, offset: LAG / dur }, ...dim.slice(1)],
        falters,
      );
    } else if (fire && !begun)
      run(fire, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE, delay: START - LAG });
    if (core && !begun)
      run(core, [{ opacity: 0 }, { opacity: getComputedStyle(core).opacity }], {
        duration: FADE,
        delay: START - LAG,
      });

    const glow = add(beam, "i", "td-beam-glow");
    glow.style.left = `${50 + endOf(play.to)}px`;
    run(
      glow,
      [
        { opacity: 0, transform: "scale(0.5)" },
        { opacity: 0.85, transform: "scale(1)", offset: 0.3 },
        { opacity: 0, transform: "scale(1.7)" },
      ],
      { duration: MOTION.reward, delay: land - 80, easing: MOTION.easeOut, fill: "both" },
    );
    if ((play.last || p.lamp) && fire) {
      const [box, r] = [beam.getBoundingClientRect(), fire.getBoundingClientRect()];
      SPARKS.forEach(([x, y, wait], i) => {
        const spark = add(beam, "span", i % 2 ? "td-spark td-spark--a" : "td-spark");
        spark.style.left = `${r.left + r.width / 2 - box.left - 2.5}px`;
        spark.style.top = `${r.top + r.height / 2 - box.top - 2.5}px`;
        const o = { duration: 300, delay: land + 450 + wait, fill: "both" } as const;
        run(
          spark,
          [
            { transform: "translate(0, 0) scale(0.6)" },
            { transform: `translate(${x}px, ${y}px) scale(1)` },
          ],
          { ...o, easing: MOTION.easeOut },
        );
        run(
          spark,
          [
            { opacity: 0 },
            { opacity: 1, offset: 0.01 },
            { opacity: 1, offset: 0.5 },
            { opacity: 0 },
          ],
          o,
        );
      });
    }

    const { old } = p;
    const filled = play.last ? wayOn(card, true) : null;
    // The button is there from the start, so a tap reaches it. Its quiet look lies over it.
    if (filled && old?.read && old.day === p.view.plan.day) {
      const quiet = add(filled.parentElement!, "div", "td-ghost");
      quiet.innerHTML = old.read;
      Object.assign(quiet.style, { left: `${filled.offsetLeft}px`, top: `${filled.offsetTop}px` });
      run(quiet, [{ opacity: 1 }, { opacity: 0 }], {
        duration: 120,
        delay: land + READ_LAG,
        easing: MOTION.easeOut,
        fill: "both",
      });
      run(filled, [{ opacity: 0 }, { opacity: 1 }], {
        duration: MOTION.base,
        delay: land + READ_LAG,
        easing: MOTION.easeOut,
      });
    }
    if (old?.day === p.view.plan.day) {
      for (const line of [...LINES, COUNT]) {
        const el = card.querySelector<HTMLElement>(line);
        const html = old.html.get(line);
        if (!el || html === el.innerHTML || el.querySelector(".td-bar")) continue;
        // What it says of the lamp is true when the light lands.
        if (line === ".td-note") {
          comeIn(el);
          continue;
        }
        if (html === undefined) continue;
        if (line === COUNT && old.done > 0) {
          roll(el, old.done);
          continue;
        }
        swap(el, html);
      }
      // The week is read by itself: today's sun rises when it turns out to count.
      if (old.sun === "today") page?.setAttribute("data-rises", "");
    }
  }

  /** The old words lie over the new ones until the light lands. */
  function swap(el: HTMLElement, html: string) {
    const ghost = add(el.parentElement!, "div", `${el.className} td-ghost`);
    ghost.innerHTML = html;
    // The second row of a line has no room when the new line has only one.
    if (ghost.offsetHeight > el.offsetHeight + 2 && el.matches(".td-line"))
      ghost.lastElementChild?.remove();
    Object.assign(ghost.style, {
      left: `${el.offsetLeft}px`,
      top: `${el.offsetTop}px`,
      width: el.matches(COUNT) ? "max-content" : `${el.offsetWidth}px`,
    });
    // Words that would lie over the next line are left out.
    if (ghost.offsetHeight > el.offsetHeight + 2) return void ghost.remove();
    run(ghost, [{ opacity: 1 }, { opacity: 0 }], {
      duration: 120,
      delay: land,
      easing: MOTION.easeOut,
      fill: "both",
    });
    comeIn(el);
    // The arrow stands right after the new count, where the old one can be longer.
    if (el.matches(COUNT) && el.nextElementSibling) comeIn(el.nextElementSibling);
  }
  function comeIn(el: Element) {
    run(el, [{ opacity: 0 }, { opacity: 1 }], {
      duration: MOTION.base,
      delay: land + 60,
      easing: MOTION.easeOut,
    });
  }

  /** The digits of the count go with the light. */
  function roll(el: HTMLElement, from: number) {
    const text = el.querySelector("b > span")?.firstChild;
    if (!text) return;
    const to = p.view.progress.done;
    const last = text.nodeValue!;
    const say = (n: number) => (text.nodeValue = last.replace(/^\d+/, String(n)));
    // React may have written another number meanwhile: then that one stays.
    let mine = say(from);
    restore = () => {
      if (text.nodeValue === mine) text.nodeValue = last;
    };
    const begin = performance.now() + START;
    const tick = (now: number) => {
      if (text.nodeValue !== mine) return;
      const k = Math.max(0, Math.min(1, (now - begin) / (land - START)));
      mine = say(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
      if (k < 1) rolling = requestAnimationFrame(tick);
    };
    rolling = requestAnimationFrame(tick);
  }

  // The layer of weather takes 640 ms from the landing: a tap ends that too.
  const rest = new Promise((r) => setTimeout(r, p.moves ? land + 640 : 2 * FADE));
  void Promise.allSettled([rest, ...all.map((a) => a.finished)]).then(clear);
}

/** A sync changed the count while the card stands: the number rolls to the new one. */
export function rollCount(card: HTMLElement, old: Words, view: TodayView): void {
  const { done, total } = view.progress;
  if (old.day !== view.plan.day || (old.done === done && old.total === total)) return;
  // Only the first number rolls: "of 40" stands still.
  const now = card.querySelector<HTMLElement>(`${COUNT} b > span`);
  const before = document.createElement("span");
  before.innerHTML = old.html.get(COUNT) ?? "";
  const said = before.querySelector("b > span");
  if (!now || !said || typeof now.animate !== "function") return;
  if (said.textContent === now.textContent) return;
  const way = done < old.done ? -1 : 1;
  const o = { duration: MOTION.slow, easing: MOTION.easeOut };
  const was = document.createElement("b");
  was.textContent = said.textContent;
  was.className = "td-ghost";
  was.setAttribute("inert", "");
  was.setAttribute("aria-hidden", "true");
  Object.assign(was.style, { left: `${now.offsetLeft}px`, top: `${now.offsetTop}px` });
  now.closest(COUNT)!.append(was);
  const gone = was.animate(
    [
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: `translateY(${-60 * way}%)` },
    ],
    { ...o, fill: "forwards" },
  );
  now.animate(
    [
      { opacity: 0, transform: `translateY(${60 * way}%)` },
      { opacity: 1, transform: "none" },
    ],
    o,
  );
  void gone.finished.catch(() => undefined).then(() => was.remove());
}
