/**
 * The word card (the bottom sheet, useBottomSheet.ts) between its peek and its full layout. The
 * two layouts differ (the full card has its tabs and the IPA above, and its buttons at the end),
 * so the switch is a shared-element morph: each part is measured in the old layout, the layout
 * changes, and the part is moved back to where it was with a transform that eases off as the
 * card travels on the sheet spring. Nothing is laid out while it plays.
 *
 * A part that would move against the card (it moves further inside the card than the card
 * travels) fades out with the card and fades in at its new place. Parts only one layout has fade
 * and slide in or out with the card. Under reduced motion the card's content cross-fades.
 */

import { SPRING, springSettled, stepSpring } from "@app/ui";

/** The card's spring: the sheet's (stiffness 273.4, damping 29.76). */
const SHEET = SPRING.sheet;

/** A part's box, from the sheet's top (px). */
export interface Box {
  top: number;
  height: number;
}

export type Part =
  | { kind: "glide"; dy: number }
  | { kind: "hop"; dy: number }
  | { kind: "in"; dir: 1 | -1 }
  | { kind: "out"; dir: 1 | -1; dy?: number };

/** How far (px) a part that comes or goes slides with the card. */
const SLIDE = 12;
/** The most (px) the card gives way past its top. */
const RUBBER = 48;
/** The fastest (px/ms) the card leaves at when let go: events in one millisecond read as more. */
const MAX_SPEED = 5;

/**
 * What a part does: `first` and `last` its box in the old and the new layout (null where it does
 * not show), `travel` how far the card moves (px), `dir` 1 up to the full card, -1 down to the peek.
 */
export function planPart(
  first: Box | null,
  last: Box | null,
  travel: number,
  dir: 1 | -1,
): Part | null {
  if (!first && !last) return null;
  if (!first) return { kind: "in", dir };
  if (!last) return { kind: "out", dir };
  const dy = first.top - last.top;
  // Inside the card the part moves by -dy; on the screen the card adds `travel` the other way.
  return dir * -dy > travel ? { kind: "hop", dy } : { kind: "glide", dy };
}

const px = (v: number) => `${+v.toFixed(2)}px`;
const move = (v: number) => (Math.abs(v) < 0.005 ? "none" : `translateY(${px(v)})`);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The part's transform and opacity at `p`, 0 the old layout to 1 the new (past 1 in an overshoot). */
export function partStyle(part: Part, p: number): { transform: string; opacity: number } {
  switch (part.kind) {
    case "glide":
      return { transform: move(part.dy * (1 - p)), opacity: 1 };
    case "hop":
      return p < 0.5
        ? { transform: move(part.dy), opacity: clamp01(1 - 2 * p) }
        : { transform: "none", opacity: clamp01(2 * p - 1) };
    case "in":
      return { transform: move(part.dir * SLIDE * (1 - clamp01(p))), opacity: clamp01(p) };
    case "out":
      return {
        transform: move((part.dy ?? 0) - part.dir * SLIDE * clamp01(p)),
        opacity: clamp01(1 - p),
      };
  }
}

/** Past the card's top: the finger's way in, giving way less and less, never past RUBBER. */
export function rubber(over: number): number {
  return over <= 0 ? 0 : (RUBBER * over) / (over + RUBBER);
}

/** The card's offset (px below its full place) for a drag `dy` from its peek, `rest` below. */
export function sheetYForDrag(rest: number, dy: number): number {
  const y = rest + dy;
  return y >= 0 ? y : -rubber(-y);
}

/**
 * The peek while a card has no peek part. While its word may still be loading (`holding`): the
 * last card's peek, no taller than `lastCap`, or null to wait out of sight. After that (an
 * error, no word): the card's own height, no taller than `cap`.
 */
export function loadingPeek(
  height: number,
  last: number | null,
  holding: boolean,
  cap: number,
  lastCap: number,
): number | null {
  if (!holding) return Math.min(height, cap);
  return last === null ? null : Math.min(last, lastCap);
}

type Size = "peek" | "full";

export interface Morph {
  /** Where the card rests in the old layout and in the new one (px below its full place). */
  readonly yFrom: number;
  readonly yTo: number;
  /** Where the card is now. */
  readonly y: number;
  /** Put the card `y` px below its full place; its parts follow. */
  set(y: number): void;
  /** Stop a finish under way where the card is (its promise gives false); returns where. */
  stop(): number;
  /** End now, in the new layout (`done`) or the old one, with nothing left over. */
  end(done: boolean): void;
  /**
   * Play on to the new layout (`done`) or back to the old one on the sheet spring, then tidy up.
   * `speed` is the finger's at the let-go (px/ms, down positive): moving toward the end, the card
   * leaves at it.
   */
  finish(done: boolean, speed?: number): Promise<boolean>;
}

/** A layer for the card and one for each part, so the compositor moves them without a repaint. */
const PART_LAYER = "transform, opacity";

/** The vertical move of a computed `transform` (a matrix), or null without one. */
function translateYOf(css: string): number | null {
  const m = /^matrix(3d)?\(([^)]+)\)$/.exec(css.trim());
  if (!m) return null;
  const v = m[2]!.split(",").map(Number);
  const y = m[1] ? v[13] : v[5];
  return y !== undefined && Number.isFinite(y) ? y : null;
}

/** At the peek these wait out of sight until the card is pulled (index.css). */
const PEEK_HIDDEN = ".k-inspector-more, .k-inspector-tabs";

const reduced = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Without a measured peek the card shows at most this share of the screen at the peek. */
export const PEEK_FALLBACK = 0.3;

/** How far (px) below its full place the card rests at `size` (index.css: --sheet-rest). */
export function restBelowFull(panel: HTMLElement, size: Size): number {
  if (size === "full") return 0;
  const h = panel.offsetHeight;
  const measured = parseFloat(panel.style.getPropertyValue("--sheet-peek"));
  const peek = Number.isFinite(measured) ? measured : window.innerHeight * PEEK_FALLBACK;
  return h - Math.min(h, peek);
}

/** The card's parts, one level deep: the children of the card, of its peek part and of its top. */
function partsOf(panel: HTMLElement): HTMLElement[] {
  const card = panel.querySelector<HTMLElement>(".k-inspector");
  if (!card) return [];
  const out: HTMLElement[] = [];
  const walk = (parent: Element) => {
    for (const el of parent.children) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.matches(".k-inspector-peek, .k-card-top, .k-card-top > header")) walk(el);
      else out.push(el);
    }
  };
  walk(card);
  return out;
}

/**
 * Give the card and its parts layers of their own now (a finger is down on the card), so the
 * move that may follow starts without painting them. Returns the undo.
 */
export function prepareMorph(panel: HTMLElement): () => void {
  const els = reduced() ? [] : partsOf(panel);
  panel.style.willChange = "transform";
  for (const el of els) el.style.willChange = PART_LAYER;
  return () => {
    panel.style.removeProperty("will-change");
    for (const el of els) el.style.removeProperty("will-change");
  };
}

/** Where `el` shows in the layout the card has now, from the card's top; null where it doesn't. */
function boxOf(
  panel: HTMLElement,
  el: HTMLElement,
): (Box & { boxTop: number; left: number; width: number; display: string }) | null {
  const r = el.getBoundingClientRect();
  const css = getComputedStyle(el);
  if (r.height <= 0 || css.opacity === "0") return null;
  if (panel.dataset["sheet"] === "peek" && el.matches(PEEK_HIDDEN)) return null;
  const p = panel.getBoundingClientRect();
  return {
    top: contentTop(panel, el),
    height: r.height,
    boxTop: r.top - p.top,
    left: r.left - p.left,
    width: r.width,
    display: css.display,
  };
}

/**
 * Where `el`'s content starts, from the card's top: its first child where it has one. The
 * buttons' bar has more padding at full, and it is the buttons that must not jump.
 */
function contentTop(panel: HTMLElement, el: HTMLElement): number {
  const inner = el.firstElementChild?.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return (inner && inner.height > 0 ? inner.top : r.top) - panel.getBoundingClientRect().top;
}

/** Where the details show, from the card's top (px); null without a scroller with a box. */
function visibleOf(
  panel: HTMLElement,
  scroller: Element | null,
): { top: number; bottom: number } | null {
  const r = scroller?.getBoundingClientRect();
  if (!r || r.height <= 0) return null;
  const p = panel.getBoundingClientRect();
  return { top: r.top - p.top, bottom: r.bottom - p.top };
}

function msOf(css: string, fallback: number): number {
  const v = parseFloat(css);
  if (!Number.isFinite(v)) return fallback;
  return /ms\s*$/.test(css.trim()) || !/s\s*$/.test(css.trim()) ? v : v * 1000;
}

const frame = (cb: (t: number) => void) =>
  typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(cb)
    : setTimeout(() => cb(performance.now()), 16);

/**
 * Start the card's move from its layout now to `to`: the layout changes at once (`data-sheet`),
 * and every part is held where it showed. The caller moves the card with `set` (a drag) and ends
 * with `finish` (or `end`). Null when the card is already in that layout.
 */
export function startMorph(panel: HTMLElement, to: Size): Morph | null {
  const from = (panel.dataset["sheet"] as Size | undefined) ?? "peek";
  if (from === to) return null;
  const yFrom = restBelowFull(panel, from);
  const yTo = restBelowFull(panel, to);
  const dir: 1 | -1 = to === "full" ? 1 : -1;
  const travel = Math.abs(yTo - yFrom);
  const quiet = reduced();
  const els = quiet ? [] : partsOf(panel);
  // Where the card is now: it may be mid-way through a CSS move (opening, springing back).
  const now = getComputedStyle(panel).transform;
  const yNow = translateYOf(now) ?? yFrom;
  // No CSS transition may run under the move: a part fading in on its own timer would read as
  // hidden (index.css: .k-inspector-more), and the card would ease to each place it is given.
  panel.style.transition = "none";
  for (const el of els) el.style.transition = "none";
  const first = els.map((el) => boxOf(panel, el));
  const scroller = panel.querySelector(".inspector-scroll");
  // The details' visible part in the old layout: a copy of a part shows only what showed there.
  const view = visibleOf(panel, scroller);
  if (!quiet) panel.dataset["sheet"] = to;
  // Back at the peek the details start from their top (useBottomSheet.ts): before measuring.
  if (!quiet && to === "peek" && scroller) scroller.scrollTop = 0;
  const plans: { el: HTMLElement; part: Part }[] = [];
  els.forEach((el, k) => {
    const a = first[k] ?? null;
    const b = boxOf(panel, el);
    let part = planPart(a, b, travel, dir);
    if (!part) return;
    let target = el;
    if (part.kind === "out" && a) {
      if (el.getBoundingClientRect().height > 0) {
        // Still in the new layout, only out of sight there: it fades where it was.
        part = {
          ...part,
          dy: a.top - contentTop(panel, el),
        };
      } else {
        // Gone from the new layout: a copy of it fades out in its old place, cut to what showed
        // of it (a part scrolled under the header stays out of sight). Nothing showed: no copy.
        const cutTop = view ? Math.max(0, view.top - a.boxTop) : 0;
        const cutBottom = view ? Math.max(0, a.boxTop + a.height - view.bottom) : 0;
        if (cutTop + cutBottom >= a.height) return;
        const ghost = el.cloneNode(true) as HTMLElement;
        ghost.removeAttribute("id");
        for (const n of ghost.querySelectorAll("[id]")) n.removeAttribute("id");
        ghost.dataset["morphGhost"] = "";
        ghost.setAttribute("aria-hidden", "true");
        ghost.inert = true;
        Object.assign(ghost.style, {
          position: "absolute",
          // Placed in the panel's padding box: inside its border.
          top: `${a.boxTop - panel.clientTop}px`,
          left: `${a.left - panel.clientLeft}px`,
          width: `${a.width}px`,
          margin: "0",
          pointerEvents: "none",
          boxSizing: "border-box",
          // Shown as it was: the new layout's rules may hide its class (index.css: .k-card-yours).
          display: a.display,
        });
        if (cutTop || cutBottom) ghost.style.clipPath = `inset(${px(cutTop)} 0px ${px(cutBottom)})`;
        panel.append(ghost);
        target = ghost;
      }
    }
    target.style.transition = "none";
    target.style.willChange = PART_LAYER;
    plans.push({ el: target, part });
  });
  panel.style.willChange = "transform";
  let y = yNow;
  let p = 0;
  const paint = () => {
    panel.style.transform = `translateY(${px(y)})`;
    for (const { el, part } of plans) {
      const s = partStyle(part, p);
      el.style.transform = s.transform;
      el.style.opacity = String(+s.opacity.toFixed(3));
    }
  };
  const at = (v: number) => (travel ? (v - yFrom) / (yTo - yFrom) : 1);
  const tidy = (done: boolean) => {
    for (const el of els) el.style.removeProperty("transition");
    panel.style.removeProperty("transition");
    if (!done) panel.dataset["sheet"] = from;
    else panel.dataset["sheet"] = to;
    for (const { el } of plans) {
      if (el.dataset["morphGhost"] !== undefined) el.remove();
      else {
        el.style.removeProperty("transform");
        el.style.removeProperty("opacity");
        el.style.removeProperty("transition");
        el.style.removeProperty("will-change");
      }
    }
    panel.style.removeProperty("transform");
    panel.style.removeProperty("will-change");
  };
  p = clamp01(at(y));
  paint();
  /** The finish under way, told when it is taken over. */
  let pending: ((ok: boolean) => void) | null = null;
  let run = 0;
  let over = false;
  const stop = () => {
    run++;
    pending?.(false);
    pending = null;
    return y;
  };
  const end = (done: boolean) => {
    stop();
    if (over) return;
    over = true;
    tidy(done);
  };
  return {
    yFrom,
    yTo,
    get y() {
      return y;
    },
    set(v) {
      y = v;
      p = clamp01(at(v));
      paint();
    },
    stop,
    end,
    finish(done, speed = 0) {
      stop();
      if (over) return Promise.resolve(false);
      const goal = done ? yTo : yFrom;
      if (quiet) {
        end(done);
        const card = panel.querySelector(".k-inspector");
        if (done && card && typeof card.animate === "function")
          card.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: msOf(getComputedStyle(panel).getPropertyValue("--dur-fast"), 150),
          });
        return Promise.resolve(true);
      }
      // The finger's speed (px/ms, down positive) carries on only when it moves toward the end,
      // and at most MAX_SPEED. The spring runs in px/s.
      const toward = Math.sign(goal - y);
      const carried = speed * toward > 0 ? Math.min(Math.abs(speed), MAX_SPEED) * toward : 0;
      let state = { x: y, v: carried * 1000 };
      // The time counts from the let-go: the next frame already moves the card.
      let last = performance.now();
      const mine = run;
      return new Promise<boolean>((resolve) => {
        pending = resolve;
        const step = () => {
          if (mine !== run) return;
          const now = performance.now();
          state = stepSpring(
            state,
            goal,
            Math.max(0, now - last) / 1000,
            SHEET.stiffness,
            SHEET.damping,
          );
          last = now;
          const settled = springSettled(state, goal);
          // Past its place the card gives way as under the finger: never more than RUBBER.
          const past = (state.x - goal) * toward;
          y = settled ? goal : past > 0 ? goal + toward * rubber(past) : state.x;
          // The card may spring past its place; its parts stay within their two places.
          p = clamp01(at(y));
          paint();
          if (!settled) {
            frame(step);
            return;
          }
          pending = null;
          over = true;
          tidy(done);
          resolve(true);
        };
        frame(step);
      });
    },
  };
}
