/**
 * The tour of the reader: five short steps, each lighting up one thing with one line. After the
 * first visit it waits (`waitForTour`) until a text is open and ready; a page left, or a text that
 * does not load, puts it back to waiting. Skip, Esc and Back end it. Tap a word,
 * its card, the sentence and its grammar, Aa and the reading modes, in the text on screen. It
 * changes nothing the person chose, and ends where they were with the card closed. Steps you can
 * do yourself say "Try it" and go on when you tap. Skippable at every step, and started again
 * from Settings → Reading (`startTour`); started away from a text, it opens the learner's current
 * story (Continue reading, else the story at their level). A target outside the screen is
 * scrolled into view; a step whose target never shows is passed over. The bubble stays inside
 * the screen (its text scrolls when there is little room), and the focus moves to each step so a
 * screen reader reads it.
 *
 * While a step shows, a transparent scrim over the whole screen takes every tap, so nothing
 * reaches the page under it; only a step that asks for it (`tap`) leaves its target open, and a
 * tap there goes on to the next step. The bubble sits above sheets (it is rendered into
 * `document.body`, above everything but toasts) and inside the safe areas.
 */
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "@app/ui";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { readLocal, writeLocal } from "../storage/local.js";
import { readLastText, readLastTextAt } from "../lastText.js";
import { useServices } from "../services/context.js";
import { readStartLevel, storyToStart } from "../services/stories.js";
import type { AppServices } from "../services/types.js";
import { pickContinue } from "../textPages.js";
import { useBackClose, useHoldPage, usePageFree } from "./backStack.js";
import { useShell } from "./ShellContext.js";
import { asTourTap } from "./tourTap.js";

const STATE = "vuurtoren.tour";
const START = "vuurtoren-tour";

interface Step {
  /** Where to point: the first visible match; "a || b" tries a first, then b. */
  target: string;
  title: string;
  text: string;
  /** The step points at a word of the story: its text names the target token's word. */
  word?: boolean;
  /** The target takes taps (the scrim has a hole there); a tap on it goes to the next step. */
  tap?: boolean;
  /** What the tour does as the step begins: open or close the card. */
  enter?: {
    /** Clicked one after another; each entry is a list of selectors, the first found wins
     *  (the first one on screen, like a step's target). */
    click?: string[][];
    /** Nothing is clicked when this is on screen already. */
    unless?: string;
    closeCard?: boolean;
  };
}

/** A word that carries meaning: not a starter function word (de, het, een, ze...). */
const CONTENT = ':is([data-pos="NOUN"], [data-pos="VERB"], [data-pos="ADJ"])';
const NEW_WORD = '.k-reader .k-tok[data-label="introduce"], .k-reader .k-tok[data-label="new"]';
// In tiers, the first tier with a word on screen wins: a gloss word has no underline in Read mode, and a
// probable new word is the least likely to be learned, so both come after the underlined ones.
export const NEW_CONTENT_WORD = [
  `[data-label="introduce"]`,
  `[data-label="new"]:not([data-probable])`,
  `[data-label="gloss"]`,
]
  .map((tier) => `.k-reader .k-tok${tier}${CONTENT}`)
  .join(" || ");

const STEPS: Step[] = [
  {
    // The first new noun, verb or adjective on the page (a token with the new-word line, glossed or not), whatever
    // the story is; else any new word, else the first word.
    target: `${NEW_CONTENT_WORD} || ${NEW_WORD} || .k-reader .k-tok`,
    word: true,
    title: "Tap a word",
    // "{word}" is the step's target token (the story varies); see `wordText`.
    text: "Tap a word to see the meaning.",
    tap: true,
  },
  {
    target: ".k-sheet .k-wc-head || .inspector-panel .k-wc-head || .inspector-panel",
    title: "Word details",
    text: "It will open its details with a sentence translation.",
    // Next on step 1 instead of a tap: the tour opens a word's card itself.
    enter: {
      click: [[NEW_CONTENT_WORD, NEW_WORD, ".k-reader .k-tok[data-i]"]],
      unless: '.shell[data-inspector="open"], .k-sheet[data-live="page"][data-state="open"]',
    },
  },
  {
    target: ".k-wc-pane:not([inert]) .sframe || .k-wc-pane:not([inert]) .wc-sentence",
    title: "The sentence and its grammar",
    text: "In the next tab there is the sentence grammar (you can also chat with AI to explain it).",
    // The sentence on the card opens its tab, and at a phone's peek the whole card with it.
    enter: { click: [[".k-wc-pane:not([inert]) .k-wc-sentence", ".k-sheet .k-card-details"]] },
  },
  {
    target: "[aria-label='Reading settings']",
    title: "Aa: how the page looks",
    text: "Here you can change the font, text size and background.",
    // A book on a phone hides its bars: Reading controls (⋯) brings them back for these steps.
    enter: {
      closeCard: true,
      click: [[".book-margin [aria-label='Reading controls']"]],
      unless: ":root:not([data-book-bare])",
    },
  },
  {
    target: ".rbar-mode, .rbar-modes",
    title: "Four ways to read",
    text: "Choose how much help you want while you read.",
  },
];

/** Room (px) between the bubble and the screen's edges or safe areas. */
const EDGE = 16;
const PAD = 6;
/** The line around the lit part (`.tour-spot`), which stays on the screen too. */
const RING = 2;
/** The least height the bubble is cut to beside its target: the title and the buttons. */
const SHORT = 180;

/** A text on screen (not its word list or another page under it). */
const READER = /^\/read\/[^/]+$/;

/** After the first visit: the tour starts with the next text that is open, unless seen before. */
export function waitForTour(): void {
  if (readLocal(STATE) !== "done") writeLocal(STATE, "pending");
}

/** The end of the first visit asked for the tour on this device, whatever became of it. */
export const tourWasAsked = (): boolean => readLocal(STATE) !== null;

/** Show the tour now. */
export function startTour(): void {
  writeLocal(STATE, "pending");
  window.dispatchEvent(new Event(START));
}

/** Step 1's text, with the word of its target token. */
const wordText = (word: string) => `Tap “${word}” to see the meaning.`;

export function visible(selector: string): Element | null {
  const choices = selector.split("||").map((c) => c.trim());
  // On the screen first, whichever tier: the tour does not move the person through the text for
  // a better word. Else the first one there is, brought into view.
  for (const c of choices) {
    const { on } = find(c);
    if (on) return on;
  }
  for (const c of choices) {
    const { off } = find(c);
    if (!off) continue;
    off.scrollIntoView?.({ block: "center", inline: "nearest" });
    return off;
  }
  return null;
}

/** The first match on the screen (the story's first word on its page, not a copy of another page
 *  in book mode), and the first one off it. Stops at the first on screen: this runs four times a
 *  second, and a story has thousands of words. */
function find(selector: string): { on?: Element; off?: Element | undefined } {
  let first: Element | undefined;
  for (const el of document.querySelectorAll(selector)) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const off =
      r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth;
    if (off && first) continue;
    if (getComputedStyle(el).visibility === "hidden") continue;
    if (!off) return { on: el };
    first = el;
  }
  return { off: first };
}

/** A page still loads its code (a slow phone) or its data: its skeleton shows. */
function loading(router: { state: { status: string } }): boolean {
  return router.state.status === "pending" || !!document.querySelector("#content .k-skeleton");
}

/** The learner's current story: Continue reading, else the story at their level (opened). */
async function currentStory(services: AppServices): Promise<string | null> {
  const cont = pickContinue(await services.listTexts(), readLastText(), readLastTextAt());
  if (cont) return cont.text.id;
  const story = storyToStart(await services.storyShelf(), readStartLevel());
  return story ? services.openStory(story.slug) : null;
}

/** A tap on the scrim stops there: the page under the walkthrough never sees it. */
function swallow(e: SyntheticEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

export function Tour() {
  const services = useServices();
  const navigate = useNavigate();
  const router = useRouter();
  // The story the tour started in (its URL keeps the page), to come back to at the end.
  const story = useRef<string | null>(null);
  const shell = useShell();
  // The step whose action (`enter`) has run.
  const entered = useRef(-1);
  // The reader steps open a story once per start of the tour (then wait for it to load).
  const opening = useRef<"no" | "busy" | "done">("no");
  const [on, setOn] = useState(false);
  const path = useRouterState({ select: (state) => state.location.pathname });
  const inReader = READER.test(path);
  // Waiting: it starts once a text is on screen with nothing over it.
  const free = usePageFree(!on && inReader && readLocal(STATE) === "pending");
  const [at, setAt] = useState(0);
  // The target's box, with the step it belongs to (a new step waits for its own target).
  const [spot, setSpot] = useState<{ at: number; rect: DOMRect } | null>(null);
  // The word the first step points at (its own text on the page).
  const [targetWord, setTargetWord] = useState("");
  // The safe box (inside --safe-*) and the bubble's height, to keep the bubble on screen.
  const safeRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ safe: DOMRect; card: number } | null>(null);

  const begin = useCallback(() => {
    opening.current = "no";
    story.current = null;
    entered.current = -1;
    setSpot(null);
    setAt(0);
    setOn(true);
  }, []);
  useEffect(() => {
    window.addEventListener(START, begin);
    return () => window.removeEventListener(START, begin);
  }, [begin]);
  useEffect(() => {
    if (!free) return;
    const timer = window.setInterval(() => {
      if (document.querySelector(".k-reader .k-tok")) begin();
    }, 250);
    return () => window.clearInterval(timer);
  }, [free, begin]);

  const end = () => {
    writeLocal(STATE, "done");
    setOn(false);
    // The card the tour opened.
    if (at > 0) shell.setInspectorOpen(false);
  };
  const next = () => (at + 1 < STEPS.length ? setAt(at + 1) : end());
  // It is on the screen: only then are Back and Esc its own.
  const shown = on && inReader && spot !== null;
  // From its start, also on Today while it looks for the text: nothing else opens by itself.
  useHoldPage(on);
  // Android Back ends the tour before it closes anything, the word card under it too.
  useBackClose(shown, end, { over: true });

  // The text it was in is left (a link, the browser's Back): wait for the next one.
  useEffect(() => {
    if (on && story.current && path !== story.current) setOn(false);
  }, [on, path]);

  // What a step does as it begins (once): the card opened or closed, a tab.
  useEffect(() => {
    const step = STEPS[at];
    if (!on || !step?.enter || entered.current === at) return;
    entered.current = at;
    const { click, unless, closeCard } = step.enter;
    if (closeCard) shell.setInspectorOpen(false);
    if (click && !(unless && document.querySelector(unless))) {
      // One after another, a moment apart, so each click's effect is on screen for the next.
      // A card that is still loading has nothing to click yet: ask again for a while.
      const press = (choices: string[], tries: number) => {
        if (entered.current !== at) return;
        const el = choices.map((c) => visible(c)).find(Boolean);
        if (el) asTourTap(() => (el as HTMLElement).click());
        // A short window's sheet shows no sentence yet: open the whole card, then ask again.
        if (tries && (!el || el.matches(".k-card-details")))
          window.setTimeout(() => press(choices, tries - 1), 250);
      };
      click.forEach((choices, k) => window.setTimeout(() => press(choices, 8), k * 250));
    }
  }, [on, at, shell]);

  // Follow the target (pages load, sheets move, the window turns); pass over a missing one
  // after a moment.
  useLayoutEffect(() => {
    if (!on) return;
    let missing = 0;
    const find = () => {
      const step = STEPS[at];
      if (!step) return;
      const el = visible(step.target);
      const at_ = router.state.location.pathname;
      // Left: the effect above takes it from here.
      if (story.current && at_ !== story.current) return;
      if (!story.current && el && READER.test(at_)) story.current = at_;
      if (step.word) setTargetWord(el?.firstChild?.textContent?.trim().toLowerCase() ?? "");
      if (!el && !document.querySelector(".k-reader")) {
        // Started away from a text: the tour brings the current story.
        if (opening.current === "no") {
          opening.current = "busy";
          void currentStory(services)
            .then((textId) => {
              if (textId) void navigate({ to: "/read/$textId", params: { textId } });
            })
            .catch(() => undefined)
            .finally(() => {
              opening.current = "done";
            });
        }
        if (opening.current === "busy") {
          missing = 0;
          setSpot(null);
          return;
        }
      }
      if (el) {
        missing = 0;
        const r = el.getBoundingClientRect();
        setSpot((old) =>
          old?.at === at &&
          old.rect.x === r.x &&
          old.rect.y === r.y &&
          old.rect.width === r.width &&
          old.rect.height === r.height
            ? old
            : { at, rect: r },
        );
      } else if (loading(router)) {
        // Not missing yet. A story that took 3 s to open lost the tour its first steps.
        missing = 0;
        setSpot(null);
      } else if (++missing > 10) {
        missing = 0;
        // No text on screen: it did not load, or there is none. The tour waits.
        if (!document.querySelector(".k-reader .k-tok")) setOn(false);
        else if (at + 1 < STEPS.length) setAt(at + 1);
        else {
          writeLocal(STATE, "done");
          setOn(false);
        }
      } else setSpot(null);
    };
    const first = window.requestAnimationFrame(find);
    const timer = window.setInterval(find, 250);
    return () => {
      window.cancelAnimationFrame(first);
      window.clearInterval(timer);
    };
  }, [on, at, services, navigate, router]);

  // Each step takes the focus, so a screen reader reads its title and text.
  useEffect(() => {
    if (on && spot?.at === at) cardRef.current?.focus({ preventScroll: true });
  }, [on, at, spot?.at]);

  // Measure the safe box and the bubble once they are on screen (and when they change).
  useLayoutEffect(() => {
    const safe = safeRef.current?.getBoundingClientRect();
    const card = cardRef.current?.offsetHeight ?? 0;
    if (!safe) return;
    setFit((old) =>
      old &&
      old.card === card &&
      old.safe.top === safe.top &&
      old.safe.bottom === safe.bottom &&
      old.safe.left === safe.left &&
      old.safe.right === safe.right
        ? old
        : { safe, card },
    );
  }, [on, at, spot]);

  // A tap on the target of a `tap` step goes on (the tap itself still reaches the target).
  useEffect(() => {
    const step = STEPS[at];
    if (!on || !step?.tap) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest(step.target.replaceAll("||", ","))) setAt((a) => (a === at ? a + 1 : a));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [on, at]);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Typed in the tour: its own, before the word card under it takes it. Else a dialog over
      // the tour may have taken the key.
      const own = cardRef.current?.contains(e.target as Node) ?? false;
      if (e.defaultPrevented || (e.eventPhase === Event.CAPTURING_PHASE && !own)) return;
      e.preventDefault();
      e.stopPropagation();
      end();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keydown", onKey);
    };
  });

  const step = STEPS[at];
  const rect = spot?.at === at ? spot.rect : null;
  if (!on || !inReader || !step || !rect) return null;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const safe = fit?.safe ?? { top: 0, bottom: vh, left: 0, right: vw };
  const width = Math.min(320, safe.right - safe.left - 2 * EDGE);
  const left = Math.min(
    Math.max(safe.left + EDGE, rect.left + rect.width / 2 - width / 2),
    safe.right - width - EDGE,
  );
  // Below the target when it is in the top half, else above it; always inside the safe box.
  const below = rect.top + rect.height / 2 < vh / 2;
  // A tall target (large text): the bubble keeps to the room beside it and its text scrolls.
  // With no room there either, it has the whole safe box.
  const room = below
    ? safe.bottom - EDGE - (rect.bottom + PAD + 12)
    : rect.top - PAD - 12 - (safe.top + EDGE);
  const maxHeight = room >= SHORT ? room : safe.bottom - safe.top - 2 * EDGE;
  const height = Math.min(fit?.card ?? 0, maxHeight);
  const wanted = below ? rect.bottom + PAD + 12 : rect.top - PAD - 12 - height;
  const top = Math.max(safe.top + EDGE, Math.min(wanted, safe.bottom - EDGE - height));
  const last = at === STEPS.length - 1;
  // A bar at the top of a phone reaches the screen's edge.
  const hole = {
    top: Math.max(RING, rect.top - PAD),
    left: Math.max(RING, rect.left - PAD),
    right: Math.min(vw - RING, rect.right + PAD),
    bottom: Math.min(vh - RING, rect.bottom + PAD),
  };
  const scrim = (style: CSSProperties, key: string) => (
    <div
      key={key}
      className="tour-scrim"
      data-testid="tour-scrim"
      style={style}
      onPointerDown={(e: ReactPointerEvent) => swallow(e)}
      onPointerUp={swallow}
      onClick={swallow}
      onTouchStart={(e) => e.stopPropagation()}
    />
  );

  return createPortal(
    <div
      className="tour"
      data-over-sheets=""
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-title"
    >
      <div className="tour-safe" ref={safeRef} aria-hidden />
      {step.tap
        ? [
            scrim({ top: 0, left: 0, right: 0, height: Math.max(0, hole.top) }, "t"),
            scrim({ top: hole.bottom, left: 0, right: 0, bottom: 0 }, "b"),
            scrim(
              {
                top: hole.top,
                left: 0,
                width: Math.max(0, hole.left),
                height: hole.bottom - hole.top,
              },
              "l",
            ),
            scrim(
              { top: hole.top, left: hole.right, right: 0, height: hole.bottom - hole.top },
              "r",
            ),
          ]
        : scrim({ inset: 0 }, "all")}
      <div
        className="tour-spot"
        aria-hidden
        style={{
          top: hole.top,
          left: hole.left,
          width: hole.right - hole.left,
          height: hole.bottom - hole.top,
        }}
      />
      <div
        key={at}
        ref={cardRef}
        className="tour-card"
        style={{ left, width, top, maxHeight }}
        role="group"
        tabIndex={-1}
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
      >
        <p className="tour-count">
          <span className="k-sr">
            {at + 1} of {STEPS.length}
          </span>
          <span className="tour-dots" aria-hidden>
            {STEPS.map((_, k) => (
              <i key={k} data-on={k === at || undefined} data-done={k < at || undefined} />
            ))}
          </span>
        </p>
        <h2 className="tour-title" id="tour-title">
          {step.title}
        </h2>
        <p className="tour-text" id="tour-text">
          {step.word && targetWord ? wordText(targetWord) : step.text}
        </p>
        <div className="tour-actions">
          <button type="button" className="tour-skip" onClick={end}>
            Skip the tour
          </button>
          {step.tap ? <span className="tour-try">Try it</span> : null}
          <Button variant={step.tap ? "ghost" : "primary"} size="sm" onClick={next}>
            {last ? "Done" : "Next"}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
