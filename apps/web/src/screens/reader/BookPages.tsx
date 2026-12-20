/**
 * Book mode: the whole text flowed into CSS columns, one screen at a time, the way web e-book
 * readers paginate (Readium, epub.js). A screen is one column on a
 * phone, or two side by side (a spread) on a wide screen. Turning moves the text sideways by
 * one screen; past the last screen the text is done (`onLeave`). The arithmetic is in
 * bookMath.ts, the paper turn's geometry in paperFold.ts; algorithms.md 4.9 explains both.
 *
 * The page is measured again whenever its room or its content changes (text size, margins,
 * glosses, the English line, a turned phone), and stays on the screen that holds the word
 * the reader was on (`anchor`).
 *
 * Turn styles: paper (a fold that follows the finger), a slide, a fade, or none. A turn that
 * lays one screen over another (paper, fade, and the move to the end) uses a copy of a screen, a
 * "leaf", that lives only for the animation. The paper turn keeps the text where it is and lays
 * a copy of the other page over it. On a slow phone a copy that is not painted yet shows the
 * page the reader is on.
 */
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import {
  type BookLayout,
  bookLayout,
  firstOnScreen,
  firstPast,
  fitsSpread,
  lastOnScreen,
  screenAt,
  screenCount,
  PHONE_WIDTH,
  sideMargin,
  spreadFits,
} from "./bookMath.js";
import {
  type FlowAnchor,
  indexOf,
  isOwnTap,
  reducedMotion,
  WORD,
  WORD_OR_BLANK,
  wordAtChar,
  wordStart,
} from "./flowAnchor.js";
import { clipOf, clipOutside, constrain, fold, paintFold, type Pt } from "./paperFold.js";
import grainLight from "./paper-grain.png";
import grainNight from "./paper-grain-night.png";
import { MEASURES, type ReaderPrefs, SPREAD_PAGES, TEXT_SIZES } from "./readerPrefs.js";

/** The fold between the two pages of a spread, in px. */
const FOLD = 72;
/**
 * How far a spread's paper reaches past the text on each side: its 40 px inset (reader.css,
 * .book-paper) and the 2 px rule drawn outside it (siteLook.css).
 */
const PAPER_REACH = 42;
/** A spread needs two pages at least this wide. */
const MIN_SPREAD_PAGE = 300;
/** Below this the stage is a phone: side margins from the setting. */
const PHONE = PHONE_WIDTH;
/** Swipes that start this close to the screen's edge belong to Android's back gesture. */
const EDGE = 20;
const EASE = "cubic-bezier(.2,.8,.2,1)";
const SLIDE_MS = 300;
/** The paper turn, from the corner to the spine: a phone's page, and a book's on a computer. */
// A little quicker than 560 ms, which felt sluggish.
const PAPER_MS = 460;
const PAPER_SPREAD_MS = 760;
const FADE_MS = 180;
const NO_SWIPE = "input, textarea, select, [role=slider], .k-popover";

export interface BookScreen {
  screen: number;
  screens: number;
  /**
   * The word the reader is on, and the first and the last word or open blank on the screen (null
   * while there is none).
   */
  anchor: FlowAnchor | null;
}

export interface BookHandle {
  /** One screen on (1) or back (-1). Past the last screen the text is done. */
  turn(dir: 1 | -1): void;
  /** Straight to screen `n` (the scrub bar), in one move. False when it did not move. */
  go(n: number): boolean;
}

interface Props {
  /** Changes when the text is planned again. */
  pageKey: string;
  /** Changes with anything that moves the text without replacing it (size, margins, …). */
  layoutKey: string;
  prefs: ReaderPrefs;
  lang: string;
  /** Open on the first word at or after `char`, once per `pageKey`. */
  start: { char: number } | null;
  /** The character offset of token `i`. */
  charOf: (i: number) => number | undefined;
  /** The text has opened on `start`: the word there. */
  onOpen: (a: FlowAnchor) => void;
  canLeave: (dir: 1 | -1) => boolean;
  onLeave: (dir: 1 | -1) => void;
  onScreen: (s: BookScreen) => void;
  /** A tap in the middle that is not on a word: hide or show the bars. */
  onMiddle: () => void;
  /** Lift the text by this much, so a word stays above the word sheet (px). */
  lift: number;
  /**
   * The px a side column open now takes from the stage (Contents on a computer). Whether the
   * book is a spread counts them in, so opening the column keeps two pages (narrower ones).
   */
  aside?: number;
  handle: RefObject<BookHandle | null>;
  children: ReactNode;
}

/** Run a Web Animation and wait for it (at once where there are none, as in tests). */
function play(el: Element, frames: Keyframe[], ms: number, easing = EASE): Promise<void> {
  if (typeof el.animate !== "function" || ms <= 0) return Promise.resolve();
  const a = el.animate(frames, { duration: ms, easing });
  return a.finished.then(
    () => undefined,
    () => undefined,
  );
}

const shift = (x: number) => `translate3d(${x}px,0,0)`;

/** The first background colour that isn't transparent, from `el` up (the paper's colour). */
function backgroundOf(el: Element | null): string {
  for (let e = el; e; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor;
    if (c && c !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(c)) return c;
  }
  return "rgb(251, 248, 242)";
}
/** Roughly how light a CSS rgb() colour is, 0 to 1. */
function lightness(c: string): number {
  const m = c.match(/[\d.]+/g)?.map(Number) ?? [255, 255, 255];
  return (0.2126 * (m[0] ?? 0) + 0.7152 * (m[1] ?? 0) + 0.0722 * (m[2] ?? 0)) / 255;
}

function remPx(rem: string): number {
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return parseFloat(rem) * root;
}

export function BookPages(props: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLSpanElement>(null);
  const leavesRef = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  // The paper's grain decoded now, not in the first turn's first frame.
  useEffect(() => {
    for (const src of [grainLight, grainNight]) {
      const img = new Image();
      img.src = src;
      void img.decode?.().catch(() => {});
    }
  }, []);
  const st = useRef({
    layout: null as BookLayout | null,
    screen: 0,
    screens: 1,
    anchor: null as number | null,
    startChar: null as number | null,
    busy: false,
    /** The text is finishing (a timer), its last screen held by a leaf; 0 when it is not. */
    leaving: 0,
    /** A tap during a turn: the turn finishes at once and this one follows. */
    queued: 0 as 0 | 1 | -1,
    hurry: false,
    /** A turn is playing (not a finger still on the page, which also sets `busy`). */
    turning: false,
    lastReport: "",
  });
  /** Animations, cut to nothing while a waiting tap hurries the current turn along. */
  const anim = (el: Element, frames: Keyframe[], ms: number, easing?: string) =>
    play(el, frames, st.current.hurry ? 0 : ms, easing);
  /** Finish the turn under way now: its animations jump to their end. */
  const hurryUp = () => {
    st.current.hurry = true;
    for (const el of [flowRef.current, leavesRef.current])
      for (const a of el?.getAnimations({ subtree: true }) ?? []) {
        try {
          a.finish();
        } catch {
          // An endless animation (a word's pulse) can't finish; it isn't the turn.
        }
      }
  };
  /** After a turn: play the tap that came in during it, if any. */
  const next = () => {
    const s = st.current;
    const q = s.queued;
    s.queued = 0;
    s.hurry = false;
    s.turning = false;
    if (q) turn(q);
  };

  const offset = (screen: number) => -screen * (st.current.layout?.step ?? 0);
  const place = (dx = 0) => {
    const flow = flowRef.current;
    if (flow) flow.style.transform = shift(offset(st.current.screen) + dx);
  };
  const style = (): ReaderPrefs["turn"] => (reducedMotion() ? "none" : latest.current.prefs.turn);

  /** The page's words in reading order. */
  const words = () => Array.from(flowRef.current?.querySelectorAll<HTMLElement>(WORD) ?? []);

  /** The screen an element is on, measured from the text's start. */
  const screenOf = (el: Element) => {
    const s = st.current;
    const flow = flowRef.current;
    if (!flow || !s.layout) return 0;
    const x = wordStart(el).left - flow.getBoundingClientRect().left;
    return screenAt(x, s.layout.step, s.screens);
  };

  /** The anchor as it is reported, with the first and the last word or open blank on the screen. */
  const anchorNow = (): FlowAnchor | null => {
    const s = st.current;
    const i = s.anchor;
    const char = i === null ? undefined : latest.current.charOf(i);
    if (i === null || char === undefined) return null;
    const list = flowRef.current?.querySelectorAll<HTMLElement>(WORD_OR_BLANK) ?? [];
    const on = (n: number) => screenOf(list[n]!);
    const at = (k: number) => (k >= 0 ? indexOf(list[k]!) : null);
    return {
      first: at(firstOnScreen(list.length, on, s.screen)),
      i,
      char,
      last: at(lastOnScreen(list.length, on, s.screen)),
    };
  };

  const report = () => {
    const s = st.current;
    const anchor = anchorNow();
    const key = `${s.screen}/${s.screens}/${anchor?.first}/${anchor?.i}/${anchor?.last}`;
    if (key === s.lastReport) return;
    s.lastReport = key;
    latest.current.onScreen({ screen: s.screen, screens: s.screens, anchor });
  };

  /**
   * Remember the first word on `screen`, without reporting it. A turn does this as it starts, so
   * a measure during the turn keeps the screen it turns to.
   */
  const anchorAt = (screen: number) => {
    const s = st.current;
    const list = words();
    const k = firstOnScreen(list.length, (i) => screenOf(list[i]!), screen);
    const i = k >= 0 ? Number(list[k]!.dataset["i"]) : NaN;
    s.anchor = Number.isFinite(i) ? i : s.anchor;
  };

  /** Remember the first word on the screen, and report it. */
  const settle = () => {
    anchorAt(st.current.screen);
    report();
  };

  /** Lay the page out for the room it has, then find the screen it should be on. */
  const measure = () => {
    const s = st.current;
    const stage = stageRef.current;
    const flow = flowRef.current;
    const end = endRef.current;
    if (!stage || !flow || !end) return;
    const w = stage.clientWidth;
    if (!w) return;
    const p = latest.current.prefs;
    const phone = w < PHONE;
    const margin = sideMargin(w, window.innerHeight, p.margins);
    const aside = latest.current.aside ?? 0;
    // With a side column open a spread is kept narrower: its sides hold the whole paper.
    const asideMargin = Math.max(margin, PAPER_REACH);
    const wide = window.innerWidth >= 1100 || window.innerWidth > window.innerHeight;
    const spread =
      p.spread &&
      wide &&
      !phone &&
      spreadFits({
        stage: w + aside,
        height: window.innerHeight,
        fontPx: TEXT_SIZES[p.size] ?? 19.5,
        fold: FOLD,
        margin,
        minPage: MIN_SPREAD_PAGE,
      }) &&
      // With a side column open, each page still gets MIN_SPREAD_PAGE px and the paper fits.
      (!aside || fitsSpread(w, MIN_SPREAD_PAGE, FOLD, asideMargin));
    const maxPage = spread ? SPREAD_PAGES[p.margins] : phone ? w : remPx(MEASURES[p.margins]);
    const l = bookLayout({
      stage: w,
      spread,
      margin: spread && aside ? asideMargin : margin,
      maxPage,
      fold: FOLD,
    });
    s.layout = l;
    stage.style.setProperty("--book-col", `${l.col}px`);
    stage.style.setProperty("--book-gap", `${l.gap}px`);
    stage.style.setProperty("--book-vw", `${l.viewport}px`);
    stage.style.setProperty("--book-side", `${l.side}px`);
    stage.style.setProperty("--book-per", String(l.perScreen));
    if (spread) stage.dataset["spread"] = "";
    else delete stage.dataset["spread"];
    // Where the text ends: the end marker, or the last word if it reaches further (in Gloss
    // the English under a word can leave the marker before it).
    const f0 = flow.getBoundingClientRect().left;
    const toks = flow.querySelectorAll(".k-tok");
    const lastWord = toks[toks.length - 1];
    const x = Math.max(
      end.getBoundingClientRect().left - f0,
      lastWord ? lastWord.getBoundingClientRect().left - f0 : 0,
    );
    s.screens = screenCount(x, l.step);
    let target = s.screen;
    let opened = false;
    if (s.startChar !== null) {
      const el = wordAtChar(flow, s.startChar, latest.current.charOf);
      s.startChar = null;
      if (el) {
        target = screenOf(el);
        s.anchor = Number(el.dataset["i"]);
        opened = true;
      }
    } else if (s.anchor !== null) {
      const el = flow.querySelector(`.k-tok[data-i="${s.anchor}"]`);
      if (el) target = screenOf(el);
    }
    s.screen = Math.min(s.screens - 1, Math.max(0, target));
    if (!s.busy || s.leaving) place();
    const at = opened ? anchorNow() : null;
    if (at) latest.current.onOpen(at);
    if (s.anchor === null) settle();
    else report();
  };

  /**
   * A copy of the page as it shows `screen`, laid over it for an animation. With `hidden` it
   * shows nothing until the turn's first frame. A phone has to paint the copy in time, so its
   * text moves with a 2D translate and paints with the leaf, and its words' draw-in lines do not
   * play again (reader.css). The words after the next screen are cut. The text before `screen`
   * stays, so the columns set each line as the book does, and the next screen stays because its
   * first line decides how this screen's last line is set.
   */
  const leafAt = (screen: number, hidden = false): HTMLElement | null => {
    const inner = innerRef.current;
    const leaves = leavesRef.current;
    if (!inner || !leaves) return null;
    clearWaiting();
    const leaf = inner.cloneNode(true) as HTMLElement;
    leaf.className = "book-leaf";
    leaf.setAttribute("aria-hidden", "true");
    leaf.inert = true;
    if (hidden) leaf.style.clipPath = clipOf([]);
    for (const el of leaf.querySelectorAll("[id]")) el.removeAttribute("id");
    const flow = leaf.querySelector<HTMLElement>(".book-flow");
    if (flow) {
      flow.style.transform = `translate(${offset(screen)}px, 0px)`;
      const list = words();
      const k = firstPast(list.length, (i) => screenOf(list[i]!), screen + 1);
      const cut = flow.querySelectorAll(WORD)[k];
      if (cut && flow.lastChild) {
        const past = document.createRange();
        past.setStartBefore(cut);
        past.setEndAfter(flow.lastChild);
        past.deleteContents();
      }
    }
    const vp = leaf.querySelector<HTMLElement>(".book-vp");
    if (vp) vp.style.transform = "none";
    leaves.append(leaf);
    return leaf;
  };

  /** The frames a clear of the copies waits for (clearLeavesSoon), 0 when none waits. */
  const clearing = useRef(0);
  const clearLeaves = () => {
    if (clearing.current) cancelAnimationFrame(clearing.current);
    clearing.current = 0;
    leavesRef.current?.replaceChildren();
  };
  /**
   * Clear the copies two frames after the text has moved under them, so a slow phone has the
   * moved text painted before the copy goes. A turn that starts in those frames clears them
   * first (leafAt, within).
   */
  const clearLeavesSoon = () => {
    if (clearing.current) cancelAnimationFrame(clearing.current);
    clearing.current = requestAnimationFrame(() => {
      clearing.current = requestAnimationFrame(clearLeaves);
    });
  };
  /** The copies of a turn that has ended, if they still wait for their frames. */
  const clearWaiting = () => {
    if (clearing.current) clearLeaves();
  };

  /**
   * The paper turn (paperFold.ts): the old screen folds away from its corner on the side it turns
   * to. On a phone the flap is the plain back of the paper; on a spread `back`, the new spread,
   * shows through the flap (the next page lands where it falls).
   */
  interface PaperRig {
    /**
     * The copy that shows the turn. Without `reveal` it is the old screen, clipped to the part
     * that stays. With `reveal` it is the new screen, clipped to the part the fold has uncovered,
     * and the text under it still shows the old screen.
     */
    leaf: HTMLElement;
    reveal: boolean;
    /** A spread: the new spread, inside `wrap`, bent onto the flap (the next page's face). */
    back: HTMLElement | null;
    wrap: HTMLElement | null;
    svg: SVGSVGElement;
    /** The side the page folds from: 1 the right edge, -1 the left. */
    dir: 1 | -1;
    w: number;
    h: number;
    /** The paper that turns: on a spread the book's pages, not the stage around them. */
    left: number;
    top: number;
    pw: number;
    ph: number;
    spine: number;
    c: Pt;
    spread: boolean;
    paper: string;
    dark: boolean;
  }
  const paperRig = (
    dir: 1 | -1,
    leaf: HTMLElement,
    backScreen: number | null,
    corner: "top" | "bottom",
    reveal = false,
  ): PaperRig | null => {
    const stage = stageRef.current;
    const leaves = leavesRef.current;
    if (!stage || !leaves) return null;
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    const spread = (st.current.layout?.perScreen ?? 1) === 2;
    let back: HTMLElement | null = null;
    let wrap: HTMLElement | null = null;
    if (spread && backScreen !== null) {
      back = leafAt(backScreen);
      if (back) {
        wrap = document.createElement("div");
        wrap.className = "book-flapwrap";
        // Hidden until the fold's first frame clips it to the flap.
        wrap.style.clipPath = clipOf([]);
        leaves.append(wrap);
        wrap.append(back);
      }
    }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "book-fold");
    leaves.append(svg);
    const paper = backgroundOf(stage);
    // On a spread the turn stays on the book: its paper's edges and spine (it once began out in
    // the margin). On a phone the page is the whole screen.
    let left = 0;
    let top = 0;
    let right = w;
    let bottom = h;
    const sheet = spread ? innerRef.current?.querySelector<HTMLElement>(".book-paper") : null;
    if (sheet) {
      const a = stage.getBoundingClientRect();
      const b = sheet.getBoundingClientRect();
      left = b.left - a.left;
      top = b.top - a.top;
      right = b.right - a.left;
      bottom = b.bottom - a.top;
    }
    const spine = spread ? (left + right) / 2 : dir > 0 ? left : right;
    const pw = spread ? (right - left) / 2 : right - left;
    return {
      leaf,
      reveal,
      back,
      wrap,
      svg,
      dir,
      w,
      h,
      left,
      top,
      pw,
      ph: bottom - top,
      spine,
      c: [dir > 0 ? right : left, corner === "bottom" ? bottom : top],
      spread,
      paper,
      dark: lightness(paper) < 0.4,
    };
  };
  /** Where the corner goes for the page to be gone (at the spine). */
  const paperEnd = (r: PaperRig): Pt => {
    const far = r.spread ? r.pw + 1 : r.pw * 1.04;
    return [r.dir > 0 ? r.c[0] - 2 * far : r.c[0] + 2 * far, r.c[1]];
  };
  /** The corner just lifted: where a tap's turn starts and a turn back ends. */
  const paperLift = (r: PaperRig): Pt => [r.c[0] - r.dir * 3, r.c[1] + (r.c[1] > 0 ? -3 : 3)];
  /** How far the turn has come, 0 at the corner to 1 at the spine. */
  const paperProgress = (r: PaperRig, p: Pt) =>
    Math.max(0, Math.min(1, Math.abs(r.c[0] - p[0]) / (2 * r.pw)));
  const paperFrame = (r: PaperRig, raw: Pt) => {
    // The page that folds: on a spread the one on the turning side; the other stays whole.
    const x0 = r.spread ? (r.dir > 0 ? r.spine : r.spine - r.pw) : r.left;
    // The corner stays where a bound page can reach (never torn off the spine).
    const p = constrain(raw, r.c, r.spine, r.pw, r.ph, r.top);
    const f = fold(r.pw, r.ph, x0, r.c, p, r.top);
    let keep = f.keep;
    if (r.spread) {
      // The leaf keeps the other page and everything around the book (outside the paper the
      // leaf is clear anyway, so the cover below shows).
      const S = r.spine;
      if (keep.length < 3)
        keep =
          r.dir > 0
            ? [
                [0, 0],
                [S, 0],
                [S, r.h],
                [0, r.h],
              ]
            : [
                [S, 0],
                [r.w, 0],
                [r.w, r.h],
                [S, r.h],
              ];
      else if (r.dir > 0) keep = [[0, 0], [S, 0], ...keep, [S, r.h], [0, r.h]];
      else {
        const k = keep.findIndex((q) => Math.abs(q[0] - S) < 0.5 && Math.abs(q[1] - r.top) < 0.5);
        if (k >= 0)
          keep = [
            ...keep.slice(0, k + 1),
            [S, 0],
            [r.w, 0],
            [r.w, r.h],
            [S, r.h],
            ...keep.slice(k + 1),
          ];
      }
    }
    r.leaf.style.clipPath = r.reveal ? clipOutside(keep, r.w, r.h) : clipOf(keep);
    if (r.back && r.wrap) {
      // The leaf's other face is the next page: mirror it over the spine, then over the fold
      // (two mirrors make a turn), so its text bends with the paper. Clip to the flap.
      r.wrap.style.clipPath = clipOf(f.flap);
      const [nx, ny] = f.n;
      const d = f.m[0] * nx + f.m[1] * ny;
      const a = 1 - 2 * nx * nx;
      const b = -2 * nx * ny;
      const e = 1 - 2 * ny * ny;
      r.back.style.transformOrigin = "0 0";
      const S = r.spine;
      r.back.style.transform = `matrix(${-a}, ${-b}, ${b}, ${e}, ${2 * S * a + 2 * d * nx}, ${2 * S * b + 2 * d * ny})`;
    }
    paintFold(
      r.svg,
      f,
      r.back ? null : r.paper,
      r.dark,
      Math.sin(Math.PI * paperProgress(r, p)),
      r.dark ? grainNight : grainLight,
    );
  };
  /** Move the corner from `a` to `b`: quick off the mark, slowing as it lands. */
  const paperMove = (r: PaperRig, a: Pt, b: Pt, ms: number) =>
    new Promise<void>((done) => {
      const t0 = performance.now();
      const frame = (t: number) => {
        // A frame's time can be before t0: on a slow phone the tap's own work (the leaf) runs
        // past the start of the next frame. Below 0 the corner would jump past the page's edge.
        const k = st.current.hurry ? 1 : Math.max(0, Math.min(1, (t - t0) / ms));
        // Ease out: the page moves the moment it's touched, then settles.
        const e = 1 - (1 - k) ** 3;
        // The corner rises a little on its way, as paper does.
        const arc = Math.sin(Math.PI * e) * r.ph * 0.06 * (r.c[1] > r.top + r.ph / 2 ? -1 : 1);
        paperFrame(r, [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e + arc]);
        if (k < 1) requestAnimationFrame(frame);
        else done();
      };
      requestAnimationFrame(frame);
    });
  const paperMs = (r: PaperRig) => (r.spread ? PAPER_SPREAD_MS : PAPER_MS);
  /** A tap's turn on. The corner lifts and the page folds away over `copy`, the new page. */
  const paperTurn = async (dir: 1 | -1, copy: HTMLElement, backScreen: number) => {
    const r = paperRig(dir, copy, backScreen, "bottom", true);
    if (!r) return;
    await paperMove(r, paperLift(r), paperEnd(r), paperMs(r));
  };
  /**
   * Back on a phone: the book is held at its left edge, so the previous page comes back from
   * the spine, folded, and lies down over this one (the turn on, played backwards).
   */
  const paperBack = async (prev: HTMLElement) => {
    const r = paperRig(1, prev, null, "bottom");
    if (!r) return;
    await paperMove(r, paperEnd(r), paperLift(r), paperMs(r));
  };

  /** One screen on or back, within this page. `dx`: where a drag left the text. */
  const within = async (dir: 1 | -1, dx: number) => {
    const s = st.current;
    const flow = flowRef.current;
    if (!flow) return;
    const from = s.screen;
    const to = from + dir;
    const how = style();
    clearWaiting();
    s.busy = true;
    s.turning = true;
    try {
      if (how === "follow") {
        s.screen = to;
        anchorAt(to);
        place();
        const step = s.layout?.step ?? 1;
        const ms = Math.max(140, SLIDE_MS * (1 - Math.min(1, Math.abs(dx) / step)));
        await anim(
          flow,
          [{ transform: shift(offset(from) + dx) }, { transform: shift(offset(to)) }],
          ms,
        );
      } else if (how === "paper" && dir < 0 && (s.layout?.perScreen ?? 1) === 1) {
        // A phone, going back: the previous page lies down over this one, then it's the page.
        s.screen = to;
        anchorAt(to);
        const prev = leafAt(to);
        if (prev) await paperBack(prev);
        place();
        clearLeaves();
      } else if (how === "paper") {
        // The text stays on this page while the fold reveals a copy of the next one, then moves.
        s.screen = to;
        anchorAt(to);
        const copy = leafAt(to, true);
        if (copy) await paperTurn(dir, copy, to);
        place();
        clearLeavesSoon();
      } else if (how === "fade") {
        s.screen = to;
        anchorAt(to);
        const oldLeaf = leafAt(from);
        place();
        if (oldLeaf) await anim(oldLeaf, [{ opacity: 1 }, { opacity: 0 }], FADE_MS, "linear");
        clearLeaves();
      } else {
        s.screen = to;
        anchorAt(to);
        place();
      }
    } finally {
      s.busy = false;
    }
    // Once more, in case the page was laid out again during the turn.
    place();
    report();
    next();
  };

  /** Nothing further this way: the page pulls back a little. */
  const bump = (dir: 1 | -1, dx: number) => {
    const flow = flowRef.current;
    if (!flow) return;
    place();
    if (reducedMotion()) return;
    const at = offset(st.current.screen);
    void play(
      flow,
      [
        { transform: shift(at + dx) },
        { transform: shift(at - dir * 18) },
        { transform: shift(at) },
      ],
      260,
    );
  };

  /** The book is the reader's again: the text did not finish, or it was planned again. */
  const stay = () => {
    const s = st.current;
    if (!s.leaving) return;
    window.clearTimeout(s.leaving);
    s.leaving = 0;
    s.busy = false;
    s.queued = 0;
    s.hurry = false;
    s.turning = false;
    clearLeaves();
    place();
  };

  /** Past the end: a copy of the last screen stays up while the text finishes. */
  const leave = (dir: 1 | -1, dx: number) => {
    const s = st.current;
    const how = style();
    const leaf = how === "none" || !s.layout ? null : leafAt(s.screen);
    if (leaf && how === "follow") leaf.style.transform = shift(dx);
    place();
    s.busy = true;
    s.turning = true;
    // The text did not finish (saving it failed): put everything back.
    s.leaving = window.setTimeout(stay, 2500);
    latest.current.onLeave(dir);
  };

  const turn = (dir: 1 | -1, dx = 0) => {
    const s = st.current;
    if (s.busy) {
      // A tap during a turn: keep it in hand and hurry the turn along, so no tap is lost.
      if (s.turning) {
        s.queued = dir;
        hurryUp();
      }
      return;
    }
    const to = s.screen + dir;
    if (!s.layout || to < 0 || to >= s.screens) {
      if (latest.current.canLeave(dir)) leave(dir, dx);
      else bump(dir, dx);
      return;
    }
    void within(dir, dx);
  };

  useImperativeHandle(props.handle, () => ({
    turn: (dir) => turn(dir),
    go: (n) => {
      const s = st.current;
      if (s.busy || !s.layout) return false;
      const to = Math.max(0, Math.min(s.screens - 1, n));
      if (to === s.screen) return false;
      const flow = flowRef.current;
      clearWaiting();
      s.screen = to;
      place();
      if (flow && style() !== "none")
        void play(flow, [{ opacity: 0.4 }, { opacity: 1 }], FADE_MS, "linear");
      settle();
      return true;
    },
  }));

  // A new plan: start at the first screen, or at the word to open on.
  useLayoutEffect(() => {
    stay();
    const s = st.current;
    s.screen = 0;
    s.anchor = null;
    s.lastReport = "";
    // From the props: `latest` is a render behind here.
    s.startChar = props.start?.char ?? null;
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs per plan
  }, [props.pageKey]);

  // The same text, laid out again.
  useLayoutEffect(() => {
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs per layout change
  }, [props.layoutKey]);

  // Changes in size or content: measure again on the next frame (once per frame).
  useEffect(() => {
    const stage = stageRef.current;
    const flow = flowRef.current;
    if (!stage || !flow) return;
    let frame = 0;
    const soon = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(soon) : null;
    ro?.observe(stage);
    const mo = new MutationObserver(soon);
    mo.observe(flow, { childList: true, subtree: true, characterData: true });
    void document.fonts?.ready.then(soon);
    return () => {
      ro?.disconnect();
      mo.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- set up once
  }, []);

  // Keyboard focus on a word on another screen (Tab, the arrow keys in the text): go there.
  useEffect(() => {
    const flow = flowRef.current;
    if (!flow) return;
    const onFocus = (e: FocusEvent) => {
      const s = st.current;
      if (s.busy || !(e.target instanceof Element)) return;
      const n = screenOf(e.target);
      if (n === s.screen) return;
      clearWaiting();
      s.screen = n;
      place();
      settle();
    };
    flow.addEventListener("focusin", onFocus);
    return () => flow.removeEventListener("focusin", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- set up once
  }, []);

  // Swipes (the page follows the finger in that style) and taps on the sides or the middle.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let start: { x: number; y: number; t: number; id: number; mouse: boolean } | null = null;
    let dragging = false;
    let shown = 0;
    let swallow = false;
    /** A paper turn that follows the finger, within this page. */
    let paperDrag: {
      rig: PaperRig;
      from: number;
      /** The first word of `from`, for a drag that goes back. */
      fromAnchor: number | null;
      to: number;
      p: Pt;
      back: boolean;
    } | null = null;
    /** A paper drag is over: on to `to`, or back to where it started. */
    const endDrag = (d: NonNullable<typeof paperDrag>, on: boolean) => {
      const s = st.current;
      if (!on) {
        s.screen = d.from;
        s.anchor = d.fromAnchor;
      }
      if (on && !d.back) clearLeavesSoon();
      else clearLeaves();
      s.busy = false;
      place();
      report();
      next();
    };
    const local = (e: PointerEvent): Pt => {
      const r = stage.getBoundingClientRect();
      return [e.clientX - r.left, Math.max(0, Math.min(r.height, e.clientY - r.top))];
    };
    const resist = (dx: number) => {
      const s = st.current;
      const dir: 1 | -1 = dx < 0 ? 1 : -1;
      const to = s.screen + dir;
      const end = (to < 0 || to >= s.screens) && !latest.current.canLeave(dir);
      return end ? dx * 0.25 : dx;
    };
    const onDown = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0) return;
      if ((e.target as Element).closest(NO_SWIPE)) return;
      if (e.clientX < EDGE || e.clientX > window.innerWidth - EDGE) return;
      start = {
        x: e.clientX,
        y: e.clientY,
        t: e.timeStamp,
        id: e.pointerId,
        mouse: e.pointerType === "mouse",
      };
      dragging = false;
      shown = 0;
    };
    const onMove = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!dragging) {
        if (start.mouse) return;
        if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
          start = null;
          return;
        }
        if (Math.abs(dx) < 10 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
        dragging = true;
      }
      if (style() === "paper") {
        const s = st.current;
        if (!paperDrag) {
          const dir: 1 | -1 = dx < 0 ? 1 : -1;
          const to = s.screen + dir;
          // Past this page's screens the turn plays on release (the next page isn't laid out).
          if (s.busy || !s.layout || to < 0 || to >= s.screens) return;
          // Always the bottom corner, held as a reader holds a book: a swipe anywhere on the
          // page lifts it, and the corner moves with the finger (a fold from the top corner,
          // pulled to the finger, looked wrong).
          const corner = "bottom";
          // A phone going back: the previous page follows the finger in from the spine.
          const back = dir < 0 && (s.layout.perScreen ?? 1) === 1;
          const from = s.screen;
          const fromAnchor = s.anchor;
          s.screen = to;
          anchorAt(to);
          // Both ways the copy shows the page the turn goes to. Going back it lies down over this
          // one. Going on, the fold reveals it and the text stays on this page until the turn
          // lands.
          const leaf = leafAt(to, !back);
          const rig = !leaf
            ? null
            : back
              ? paperRig(1, leaf, null, corner)
              : paperRig(dir, leaf, to, corner, true);
          if (!rig) {
            s.screen = from;
            s.anchor = fromAnchor;
            return;
          }
          s.busy = true;
          paperDrag = { rig, from, fromAnchor, to, p: back ? paperEnd(rig) : rig.c, back };
        }
        const r = paperDrag.rig;
        const [fx, fy] = local(e);
        const r0 = stage.getBoundingClientRect();
        const dxp = fx - (start.x - r0.left);
        const dyp = fy - (start.y - r0.top);
        // On: the corner follows the movement a little faster than the finger, so a short swipe
        // turns well. Back: the previous page unrolls from the spine as the finger crosses.
        paperDrag.p = paperDrag.back
          ? [paperEnd(r)[0] + 2 * dxp, r.c[1] + dyp * 0.5]
          : [r.c[0] + 1.4 * dxp, r.c[1] + dyp * 0.5];
        paperFrame(r, paperDrag.p);
        return;
      }
      if (st.current.busy || style() !== "follow") return;
      shown = resist(dx);
      place(shown);
    };
    const onUp = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const s = start;
      start = null;
      if (!dragging) return;
      dragging = false;
      swallow = true;
      window.setTimeout(() => (swallow = false), 400);
      const dx = e.clientX - s.x;
      const width = st.current.layout?.viewport ?? stage.clientWidth;
      const far = Math.abs(dx) > width / 3;
      const flick = Math.abs(dx) > 30 && e.timeStamp - s.t < 250;
      if (paperDrag) {
        const d = paperDrag;
        paperDrag = null;
        const r = d.rig;
        if (d.back) {
          // The previous page: past the middle (or a flick right) it lies down, else it goes back.
          const on = paperProgress(r, d.p) < 0.6 || (flick && dx > 0);
          void paperMove(r, d.p, on ? paperLift(r) : paperEnd(r), on ? 320 : 260).then(() =>
            endDrag(d, on),
          );
          return;
        }
        const past = paperProgress(r, d.p) > 0.3;
        const on = past || (flick && Math.sign(-dx) === r.dir);
        void paperMove(r, d.p, on ? paperEnd(r) : r.c, on ? 340 : 240).then(() => endDrag(d, on));
        return;
      }
      if ((far || flick) && !st.current.busy) turn(dx < 0 ? 1 : -1, shown);
      else if (shown) {
        const flow = flowRef.current;
        const at = offset(st.current.screen);
        place();
        if (flow)
          void play(flow, [{ transform: shift(at + shown) }, { transform: shift(at) }], 220);
      }
    };
    const onCancel = () => {
      if (dragging && shown) place();
      start = null;
      dragging = false;
      // A paper turn the system took away (a gesture, a call): put the page back, free the book.
      if (paperDrag) {
        const d = paperDrag;
        paperDrag = null;
        endDrag(d, false);
      }
    };
    const onClick = (e: MouseEvent) => {
      if (swallow) {
        swallow = false;
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      if (e.defaultPrevented || !(e.target instanceof Element)) return;
      if (isOwnTap(e.target)) return;
      const r = stage.getBoundingClientRect();
      const x = (e.clientX - r.left) / Math.max(1, r.width);
      if (x < 1 / 3) turn(-1);
      else if (x > 2 / 3) turn(1);
      else latest.current.onMiddle();
    };
    stage.addEventListener("pointerdown", onDown);
    stage.addEventListener("pointermove", onMove);
    stage.addEventListener("pointerup", onUp);
    stage.addEventListener("pointercancel", onCancel);
    stage.addEventListener("click", onClick, true);
    return () => {
      stage.removeEventListener("pointerdown", onDown);
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerup", onUp);
      stage.removeEventListener("pointercancel", onCancel);
      stage.removeEventListener("click", onClick, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- set up once
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(st.current.leaving);
      clearLeaves();
    },
    [],
  );

  return (
    <div
      ref={stageRef}
      className="book"
      style={{ "--book-lift": `${props.lift}px` } as CSSProperties}
    >
      <div ref={innerRef} className="book-inner">
        <div className="book-paper" aria-hidden />
        <div className="book-vp">
          <div
            ref={flowRef}
            className="book-flow"
            lang={props.lang}
            {...(props.prefs.justify ? { "data-justify": "" } : {})}
          >
            {props.children}
            <span ref={endRef} className="book-end" aria-hidden />
          </div>
        </div>
      </div>
      <div ref={leavesRef} className="book-leaves" aria-hidden />
    </div>
  );
}
