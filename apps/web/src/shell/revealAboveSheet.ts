/**
 * Below 900px the inspector is a bottom sheet. After selecting a word, scroll the content so
 * the word sits above the sheet instead of under it. Runs after the sheet has laid out.
 * A book page can't scroll: `liftAboveSheet` says how far to lift the text instead, and the
 * page stays on its screen.
 */
import { flipFrom, MOTION, scrollBehavior } from "@app/ui";
import { useSyncExternalStore } from "react";

/** The phone check: below this the layout is the phone's (the CSS breakpoint). */
const PHONE_QUERY = "(max-width: 899px)";

/** True on a phone-sized window, following the window. */
export function usePhoneWindow(): boolean {
  return useSyncExternalStore(
    (changed) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const q = window.matchMedia(PHONE_QUERY);
      q.addEventListener?.("change", changed);
      return () => q.removeEventListener?.("change", changed);
    },
    isSheet,
    () => false,
  );
}

/** The share of the screen the sheet shows at its peek before it has been measured. */
const SHEET_PEEK = 0.3;
/** The new word card's peek, at most half the screen. */
const CARD_PEEK = 401;
const MARGIN = 24;
/** How many frames the card's sheet is waited for. */
const SHEET_WAIT = 30;
/** In a lesson the room over the card is low: as far as an answer keeps from the panel (result.css). */
const LESSON_MARGIN = 10;

/** The peek's height: measured into `--sheet-peek` (useBottomSheet.ts), else a guess. */
function peekHeight(sheet: HTMLElement): number {
  const measured = parseFloat(sheet.style.getPropertyValue("--sheet-peek"));
  return Number.isFinite(measured) ? measured : window.innerHeight * SHEET_PEEK;
}

/** The new word card is open as a sheet. */
const cardSheet = () =>
  document.querySelector('.k-sheet[data-live="page"][data-state="open"]') !== null;

const isSheet = () =>
  typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;

/**
 * Where the top of the sheet's peek comes to rest (the sheet may still be sliding), or null
 * without a sheet. The peek is what the text keeps clear of. Pulled up to full, the card covers
 * the text, and the text stays where it is.
 */
function sheetTop(): number | null {
  // The new word card is a sheet of its own, and its peek has one height (WordCardSheet.tsx).
  if (cardSheet()) return window.innerHeight - Math.min(CARD_PEEK, window.innerHeight / 2);
  const sheet = document.querySelector<HTMLElement>(".inspector-panel");
  // On a computer the new card is a column, also under 900 px.
  if (!sheet || sheet.querySelector(".k-wc")) return null;
  // Its bottom edge is fixed (useBottomSheet.ts).
  const bottom = sheet.getBoundingClientRect().bottom;
  const slide = new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42;
  return bottom - slide - Math.min(sheet.offsetHeight, peekHeight(sheet));
}

/** Where the lesson or the page stood before the card moved it, and what was on it then. */
let stood: { box: HTMLElement; kept: Element | null; top: number; text: number } | null = null;
/** The part of the panel after an answer that scrolls inside it. */
const panelText = (panel: Element | null) => panel?.querySelector<HTMLElement>(".k-result-text");

/** Once per card: a second word does not move the place to go back to. */
function remember(box: HTMLElement, kept: Element | null): void {
  if (stood?.box !== box || stood.kept?.isConnected === false)
    stood = { box, kept, top: box.scrollTop, text: panelText(kept)?.scrollTop ?? 0 };
}

/**
 * The card closed: the lesson or the page goes back to where it stood, unless it went on to a new
 * question or another page.
 */
export function standBack(): void {
  const was = stood;
  stood = null;
  if (!was?.box.isConnected || was.kept?.isConnected === false) return;
  const text = panelText(was.kept);
  const back = () => {
    was.box.scrollTop = was.top;
    if (text) text.scrollTop = was.text;
  };
  back();
  // A smooth scroll that still ran takes one more step after this one.
  requestAnimationFrame(() => {
    if (stood === null) back();
  });
}

export function revealAboveSheet(target: Element | null): void {
  if (!target) return;
  // The panel after an answer stands under the part of the lesson that scrolls.
  const frame = target.closest(".k-lesson");
  const lesson = frame?.querySelector<HTMLElement>(".k-lesson-scroll");
  const band = frame?.querySelector<HTMLElement>(".ex-strip") ?? null;
  if (lesson) remember(lesson, band);
  const was = band?.getBoundingClientRect();
  const place = (frames: number) => {
    if (lesson) {
      revealInLesson(lesson, band, target);
      if (band && was && cardSheet() && band.dataset["motion"] === "on")
        flipFrom(band, was, { duration: MOTION.slow, property: "translate" });
      return;
    }
    // The card's sheet can come some frames after the tap. Until then the shell's panel, which a
    // phone does not draw, would be measured as a sheet at the screen's top.
    if (!cardSheet() && !document.querySelector(".inspector-panel")?.getClientRects().length) {
      if (frames) requestAnimationFrame(() => place(frames - 1));
      return;
    }
    if (!cardSheet() && !isSheet()) return;
    const content = document.getElementById("content");
    const top = sheetTop();
    if (top === null || !content) return;
    const r = target.getBoundingClientRect();
    if (r.bottom > top - MARGIN) {
      remember(content, target);
      content.scrollBy({ top: r.bottom - top + MARGIN * 2, behavior: scrollBehavior() });
    } else if (r.top < content.getBoundingClientRect().top + MARGIN) {
      remember(content, target);
      content.scrollBy({ top: r.top - content.getBoundingClientRect().top - MARGIN * 2 });
    }
  };
  requestAnimationFrame(() => place(SHEET_WAIT));
}

/**
 * A lesson's frame ends at the card's peek, or beside its column on a computer (index.css), and the
 * panel after an answer at the frame's end. A word of the panel is scrolled to inside it, and the
 * question stays in sight over it. A word of the question is kept in sight itself.
 */
function revealInLesson(lesson: HTMLElement, band: HTMLElement | null, target: Element): void {
  const inBand = !!band?.contains(target);
  if (inBand) target.scrollIntoView({ block: "nearest" });
  const el = inBand
    ? (lesson.querySelector(".ex-prompt") ?? lesson.querySelector(".ex-ask"))
    : target;
  if (!el) return;
  const room = lesson.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const under = r.bottom + LESSON_MARGIN - room.bottom;
  // Its first line stays in sight when it is higher than the room.
  const by = Math.min(Math.max(under, 0), r.top - room.top);
  if (by) lesson.scrollBy({ top: by, behavior: scrollBehavior() });
}

/** How far (px) `el` is lifted at this moment; it may be moving. */
export function liftedBy(el: Element | null): number {
  const transform = el ? getComputedStyle(el).transform : "";
  return !transform || transform === "none" ? 0 : -new DOMMatrixReadOnly(transform).m42;
}

/**
 * Book and Scroll: how far (px) to lift the text so `target` shows above the sheet's peek (call it
 * again as the peek grows). Never so far that the word goes under the top of `room` (the page's
 * own box). 0 when it is clear; null without a sheet.
 */
export function liftAboveSheet(target: Element | null, room: Element | null): number | null {
  if (!target || !room || !isSheet()) return null;
  const top = sheetTop();
  if (top === null) return null;
  // The lift the text has at this moment (it may be moving), so the word's own place is known.
  const current = liftedBy(target.closest(".book-vp, .scroll-lift"));
  const r = target.getBoundingClientRect();
  const bottom = r.bottom + current;
  if (bottom <= top - MARGIN) return 0;
  // At most up to the top of the book's area: a low word on a short phone needs every pixel
  // once the card has Word details too.
  const most = Math.max(0, r.top + current - room.getBoundingClientRect().top);
  return Math.round(Math.min(most, bottom - top + MARGIN));
}
