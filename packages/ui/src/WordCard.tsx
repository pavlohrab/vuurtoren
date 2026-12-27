import type { InspectorEntry } from "@app/core";
import * as RTabs from "@radix-ui/react-tabs";
import { X } from "lucide-react";
import {
  type ReactNode,
  startTransition,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "./cn.js";
import { Skeleton } from "./Feedback.js";
import { MOTION } from "./motion.js";
import { useTabSwipe } from "./useTabSwipe.js";
import { WordCardDetails, WordCardFooter } from "./WordCardFooter.js";
import type { SheetSize } from "./useDragSheet.js";
import { CardSheetContext } from "./WordCardSheet.js";
import { wordCardState } from "./wordCardState.js";

export type CardTab = "word" | "sentence" | "yours";
const TABS: { tab: CardTab; label: string }[] = [
  { tab: "word", label: "Word" },
  { tab: "sentence", label: "Sentence" },
  { tab: "yours", label: "Your card" },
];
const ALL = TABS.map((t) => t.tab);
const indexOf = (tab: CardTab) => ALL.indexOf(tab);

export interface WordCardProps {
  entry: InspectorEntry | null;
  /** The `wordId` that `entry` was asked for with. Under another one it is not shown. */
  entryFor: string | null;
  /** Names the word that was asked for. */
  wordId: string;
  /** The caller sets it back to `"word"` with each new word. */
  tab: CardTab;
  onTab(t: CardTab): void;
  /** In a `WordCardSheet`, or a column of a page on a computer. */
  as: "sheet" | "region";
  /** The size the sheet gives its children is `"peek"`. */
  atPeek?: boolean;
  onClose?: () => void;
  back?: { label: string; onBack(): void };
  /** The word as it was tapped: the head until the entry is here. */
  said?: string;
  /** It did not load: the shape of what was coming goes. */
  failed?: boolean;
  play: ReactNode;
  /** The Word tab under `peek`. */
  word: ReactNode;
  sentence: ReactNode;
  yours: ReactNode;
  /** The top of the Word tab, which the peek shows too: the form, the meaning, the sentence. */
  peek: ReactNode;
  footer: ReactNode;
}

/** Over this many letters the headword takes the smaller size. */
const LONG_WORD = 16;
/** Above the peek by this much, the card is on its way up. */
const LEFT_PEEK = 8;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (n: number) => {
  const x = clamp01(n);
  return x * x * (3 - 2 * x);
};
const px = (n: number) => `translateY(${Math.round(n * 100) / 100 + 0}px)`;
/** The room that what stands under the sentence (`data-wc-after`) takes, 0 without it. */
function underSentence(card: Element): number {
  const el = card.querySelector<HTMLElement>("[data-wc-after]");
  return el ? el.offsetHeight + (parseFloat(getComputedStyle(el).marginTop) || 0) : 0;
}

/**
 * Once the browser has nothing to do; without that call (Safari), soon. The return ends the wait.
 */
function whenIdle(then: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(then, { timeout: 1000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(then, 50);
  return () => clearTimeout(id);
}

/** What the word card shows until its word is here, as tall as a word's peek. */
const SHAPE = (
  <div className="k-wc-shape" aria-hidden="true">
    <Skeleton style={{ width: "46%" }} />
    <Skeleton style={{ width: "58%", height: 20 }} />
    <Skeleton style={{ width: "92%", height: 20 }} />
    <Skeleton style={{ width: "70%", height: 20 }} />
  </div>
);

/**
 * The word card: the head, the tabs Word, Sentence and Your card, and the foot. At the
 * peek it is the top of the Word tab with the foot; the rest is not on the page until the card
 * is still and the browser idle, or it first moves up.
 */
export function WordCard(p: WordCardProps) {
  const { wordId, tab, as, atPeek = false, back } = p;
  const index = indexOf(tab);
  const sheet = useContext(CardSheetContext);
  const ownTitle = useId();
  const title = sheet?.title ?? ownTitle;

  const late = p.entry !== null && p.entryFor !== wordId;
  const entry = late ? null : p.entry;

  // The panes that are on the page for this word: each one from when it is chosen. A sheet has the
  // others too, but what is not shown is built while nothing moves (`buildNext`).
  const [shown, setShown] = useState<{ wordId: string; tabs: CardTab[] }>({ wordId, tabs: [] });
  const before = shown.wordId === wordId ? shown.tabs : [];
  const needs = atPeek && tab === "word" ? [] : [tab];
  const build = (tabs: CardTab[]) => setShown({ wordId, tabs: [...new Set([...before, ...tabs])] });
  if (shown.wordId !== wordId || needs.some((t) => !before.includes(t))) build(needs);

  const root = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const rule = useRef<HTMLSpanElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const panes = () => [...(track.current?.children ?? [])].filter((n) => n instanceof HTMLElement);

  const swipe = useTabSwipe({
    view,
    track,
    rule,
    index,
    count: TABS.length,
    enabled: as === "sheet" && !atPeek && entry !== null,
    onIndex: (i) => p.onTab(ALL[i]!),
  });

  // A finger on its way to another tab finds it there.
  if (swipe.sliding && before.length < ALL.length) build(ALL);

  /** One pane at a time, so that a press in between is answered. The Word tab first, at the peek. */
  const buildNext = useEffectEvent(() => {
    const next = (resting() === "peek" ? ["word" as const] : ALL).find((t) => !before.includes(t));
    if (next) startTransition(() => build([next]));
  });
  const waits = useRef<(() => void) | null>(null);
  const still = (rests: boolean) => {
    waits.current?.();
    waits.current = rests ? whenIdle(buildNext) : null;
  };
  /** The size the sheet rests at or is going to, which `atPeek` gives only once it rests. */
  const resting = (): SheetSize => sheet?.goal() ?? (atPeek ? "peek" : "full");

  // While the sheet moves: the tabs over the panes, and the peek.
  const rise = useRef<{ tabs: number; peek: number } | null>(null);
  /** It rests at the peek, with its sentence cut for that. */
  const fits = useRef(false);
  /** The peek that the sentence was last cut for while the sheet moved. */
  const cutFor = useRef<number | null>(null);
  /** At the peek the sentence shows whole lines, and its English only when all of it fits. */
  const fit = () => {
    const [card, pane] = [root.current, panes()[0]];
    const dutch = pane?.querySelector<HTMLElement>(".k-wc-dutch");
    if (!card || !pane || !dutch) return;
    card.removeAttribute("data-short");
    card.style.removeProperty("--wc-lines");
    // Moving, the pane is laid out as at full.
    const below = rise.current ? rise.current.peek - rise.current.tabs : 0;
    const room = pane.clientHeight - below - underSentence(card);
    const line = parseFloat(getComputedStyle(dutch).lineHeight);
    const lines = Math.min(3, Math.round(dutch.scrollHeight / line));
    const from = dutch.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    const english = dutch.parentElement?.querySelector<HTMLElement>(".k-wc-english");
    if (from + lines * line + (english ? english.offsetHeight + 2 : 0) <= room) return;
    // The last line's own space may go under the foot, its letters not.
    const whole = Math.min(lines, Math.max(0, Math.floor((room + 5 - from) / line)));
    card.setAttribute("data-short", String(whole));
    card.style.setProperty("--wc-lines", String(whole || 1));
  };
  /**
   * Large text makes the foot too tall for the peek. The word and its meaning then come first, as
   * far as Word details stays in sight; the buttons are under it.
   */
  const wordFirst = () => {
    const [card, pane, end] = [root.current, panes()[0], foot.current];
    if (!card || !pane || !end) return;
    card.style.removeProperty("--wc-first");
    const fits = card.scrollHeight <= card.clientHeight + 1;
    // The peek that a rule made taller may have just room for the foot, and none for the meaning.
    if (fits && !underSentence(card)) return;
    const bottom = (el: Element, from: Element) =>
      el.getBoundingClientRect().bottom - from.getBoundingClientRect().top;
    const details = end.querySelector("button.k-card-details");
    const most = card.clientHeight - (details ? bottom(details, end) : 0);
    const word = pane.querySelector("h2");
    const meaning = pane.querySelector(".card-meaning") ?? word;
    if (!word || !meaning) return;
    // The meaning's first line stays also where that leaves Word details under the fold.
    const top = meaning.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    const first = top + (parseFloat(getComputedStyle(meaning).lineHeight) || 0);
    const want = Math.max(bottom(word, pane), first, Math.min(bottom(meaning, pane), most));
    if (fits && want <= pane.clientHeight) return;
    card.style.setProperty("--wc-first", `${Math.ceil(want)}px`);
  };
  /** Resting at the peek with more than fits over the foot: an edge says that the text goes on. */
  const markCut = () => {
    const pane = panes()[0];
    if (as !== "sheet" || resting() !== "peek" || !pane) return;
    wordFirst();
    fit();
    fits.current = !rise.current;
    root.current?.toggleAttribute("data-cut", pane.scrollHeight > pane.clientHeight + 16);
  };
  const landed = useEffectEvent(markCut);
  const fitted = useEffectEvent(fit);

  // The peek is as much taller as what stands under the sentence. While the next word loads it
  // stays as it was.
  const grow = useEffectEvent(() => {
    if (sheet && entry && root.current) sheet.setUnder(underSentence(root.current));
  });
  useLayoutEffect(() => grow());

  // A phone that is turned has another peek.
  useEffect(() => {
    if (as !== "sheet") return;
    const turned = () => landed();
    window.addEventListener("resize", turned);
    return () => window.removeEventListener("resize", turned);
  }, [as]);

  // The sheet moves as one piece, laid out at full. The word keeps its place from the peek, the
  // tabs come in over it, and the foot stays at the screen's bottom.
  const isUp = useRef(false);
  const showMore = useEffectEvent(() => {
    // Under a finger that drags: the drag goes first.
    if (!before.includes("word")) startTransition(() => build(["word"]));
  });
  useLayoutEffect(
    () =>
      sheet?.follow((at) => {
        const [card, all, row, end] = [root.current, inner.current, tabs.current, foot.current];
        if (!card || !all || !row || !end) return;
        const details = end.querySelector<HTMLElement>("button.k-card-details");
        if (!at) {
          rise.current = null;
          isUp.current = false;
          card.removeAttribute("data-up");
          for (const el of [all, row, end, details])
            if (el) el.style.transform = el.style.opacity = el.style.pointerEvents = "";
          still(true);
          return landed();
        }
        if (!rise.current) {
          still(false);
          rise.current = { tabs: view.current?.offsetTop ?? 0, peek: at.rest };
          // Up from the peek it is as it was there.
          if (!fits.current || cutFor.current !== at.rest) fitted();
          fits.current = false;
          cutFor.current = at.rest;
        } else if (cutFor.current !== at.rest) {
          // On its way the peek got another height.
          rise.current.peek = cutFor.current = at.rest;
          fitted();
        }
        const { tabs: over } = rise.current;
        const up = at.peek > 0 ? 1 - clamp01(at.y / at.peek) : 1;
        const left = at.y < at.peek - LEFT_PEEK || at.peek === 0;
        if (left !== isUp.current) {
          isUp.current = left;
          card.toggleAttribute("data-up", left);
          if (left) showMore();
        }
        all.style.transform = px(-(1 - up) * over);
        row.style.opacity = String(Math.round(smooth((up - 0.15) / 0.7) * 1000) / 1000);
        row.style.pointerEvents = up < 0.9 ? "none" : "";
        end.style.transform = px(-Math.min(at.peek, Math.max(0, at.y)));
        if (details) details.style.opacity = String(Math.round((1 - up) * 1000) / 1000);
      }),
    [sheet],
  );
  useEffect(() => {
    if (sheet && entry && !rise.current) still(true);
    return () => still(false);
  }, [sheet, entry, wordId, atPeek, before.length]);

  // The peek shows the Word tab. A tab asked for there opens the card; a card that comes down goes
  // back to Word.
  const placed = useRef<{ atPeek: boolean } | null>(null);
  const settleTab = useEffectEvent(() => {
    const atPeek = resting() === "peek";
    const cameDown = placed.current !== null && !placed.current.atPeek;
    placed.current = { atPeek };
    if (!atPeek) return;
    if (tab !== "word" && !cameDown) return sheet?.expand();
    for (const el of [root.current, panes()[0]]) if (el) el.scrollTop = 0;
    if (tab !== "word") p.onTab("word");
  });
  useLayoutEffect(() => settleTab(), [atPeek, tab]);
  useLayoutEffect(
    () =>
      sheet?.onGoal(() => {
        if (resting() === "full") showMore();
        settleTab();
        keepFocus();
        // The text is live again as soon as the card starts down. React has the same once it rests.
        const word = panes()[0]?.querySelector("h2");
        if (resting() === "peek") word?.setAttribute("aria-live", "polite");
        else word?.removeAttribute("aria-live");
      }),
    [sheet],
  );

  // The old pane lies over the new one while it fades (C7). Pressed back halfway, the two change
  // places and go on from what shows.
  const fades = useRef(new Map<HTMLElement, { from: number; anim: Animation }>());
  const endFades = () => {
    for (const { anim } of fades.current.values()) anim.cancel();
    fades.current.clear();
  };
  const crossFade = (from: number, to: number) => {
    const all = panes();
    const [out, into] = [all[from], all[to]];
    if (!out || !into || typeof out.animate !== "function") return;
    const back = fades.current.get(into);
    const seen = back ? 1 - Number(getComputedStyle(into).opacity) : 1;
    back?.anim.cancel();
    const anim = out.animate([{ opacity: seen }, { opacity: 0 }], {
      duration: MOTION.fast,
      easing: MOTION.easeOut,
      fill: "forwards",
    });
    fades.current.set(out, { from, anim });
    out.setAttribute("data-out", "");
    for (const [el, f] of fades.current) el.style.transform = `translateX(${(to - f.from) * 100}%)`;
    anim.onfinish = anim.oncancel = () => {
      if (fades.current.get(out)?.anim !== anim && fades.current.has(out)) return;
      fades.current.delete(out);
      out.removeAttribute("data-out");
      out.style.transform = "";
      anim.oncancel = null;
      anim.cancel();
    };
  };

  /** The word and whether it is here: with another one, the content is new. */
  const content = `${entry ? "in" : p.failed ? "failed" : "loading"} ${wordId}`;
  const drawn = useRef({ index, wordId, content });
  const change = useEffectEvent(() => {
    const was = drawn.current;
    drawn.current = { index, wordId, content };
    if (was.wordId !== wordId) {
      swipe.stop();
      endFades();
      for (const el of [root.current, ...panes()]) if (el) el.scrollTop = 0;
    } else if (was.index !== index && !swipe.follow(index)) crossFade(was.index, index);
    if (was.content !== content)
      track.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], {
        duration: MOTION.fast,
        easing: MOTION.easeOut,
      });
    if (was.content !== content) markCut();
  });
  useLayoutEffect(() => change(), [index, wordId, content]);

  // What had the focus may be gone or not shown any more. Then the tab has it at full and the word
  // at the peek. The focus outside the card is never touched.
  const held = useRef<Element | null>(null);
  const keepFocus = useEffectEvent(() => {
    const atPeek = resting() === "peek";
    if (atPeek && tab !== "word") return;
    const at = document.activeElement;
    const removed =
      (!at || at === document.body) && held.current !== null && !held.current.isConnected;
    const hidden =
      !!at &&
      !!root.current?.contains(at) &&
      (at.closest("[inert]") !== null ||
        at.closest(atPeek ? ".k-wc-tabs" : ".k-card-details") !== null);
    if (!removed && !hidden) return;
    held.current = null;
    const to =
      removed || atPeek || !entry
        ? panes()[index]?.querySelector<HTMLElement>("h2")
        : tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    to?.focus({ preventScroll: true });
  });
  useLayoutEffect(() => keepFocus(), [index, atPeek, content]);

  const lemma = entry
    ? entry.surface.toLocaleLowerCase() === entry.lemma.toLocaleLowerCase()
      ? entry.surface
      : entry.lemma
    : p.said;
  const long = (lemma?.match(/\p{L}/gu)?.length ?? 0) > LONG_WORD;
  const head = (id: string, live: boolean) => (
    <>
      {back ? (
        <button type="button" className="k-wc-back" onClick={back.onBack}>
          ← <span lang="nl">{back.label}</span>
        </button>
      ) : null}
      <div className="k-wc-head">
        <h2
          id={id}
          className="k-wc-word"
          tabIndex={-1}
          lang={lemma ? "nl" : undefined}
          data-long={long ? "" : undefined}
          // At the peek the focus stays in the text, so a second word is said from here.
          aria-live={live ? "polite" : undefined}
        >
          {entry?.article ? (
            <>
              <span className="k-wc-article">{entry.article}</span>{" "}
            </>
          ) : null}
          {lemma ?? (
            <>
              <Skeleton style={{ width: "6em", height: "1em" }} />
              <span className="k-sr">Loading the word</span>
            </>
          )}
        </h2>
        {entry ? p.play : null}
      </div>
    </>
  );
  const waiting = entry || p.failed ? null : SHAPE;
  const body = (t: CardTab) => {
    if (!entry) return waiting;
    if (t !== "word") return p[t];
    return (
      <>
        {p.peek}
        {before.includes("word") ? <div className="k-wc-more">{p.word}</div> : null}
      </>
    );
  };

  return (
    <RTabs.Root asChild value={tab} onValueChange={(t) => p.onTab(t as CardTab)}>
      <div
        ref={root}
        className={cn("k-wc", as === "region" && "k-wc--region")}
        data-look="0.5"
        data-closes={p.onClose ? "" : undefined}
        // No entry, so no tabs and nothing to open (they keep their room).
        data-bare={entry ? undefined : ""}
        {...(as === "region" ? { role: "region", "aria-labelledby": title } : {})}
        onFocus={(e) => void (held.current = e.target)}
        onBlur={(e) => {
          if (e.target.isConnected) held.current = null;
        }}
      >
        <div ref={inner} className="k-wc-in">
          <div ref={tabs} className="k-wc-tabs">
            <RTabs.List className="k-tabs-list k-tabs-list--ruled" aria-label="Details">
              {TABS.map((t) => (
                <RTabs.Trigger key={t.tab} value={t.tab} className="k-tabs-trigger">
                  {t.label}
                </RTabs.Trigger>
              ))}
              <span ref={rule} className="k-wc-rule" data-at={index} aria-hidden="true" />
            </RTabs.List>
          </div>
          <div ref={view} className="k-wc-view" {...swipe.handlers}>
            <div ref={track} className="k-wc-track" data-at={index}>
              {TABS.map((t) => (
                <RTabs.Content
                  key={t.tab}
                  value={t.tab}
                  forceMount
                  className="k-wc-pane"
                  tabIndex={atPeek ? -1 : 0}
                  inert={t.tab !== tab && !swipe.sliding}
                >
                  {t.tab === "word" || before.includes(t.tab) ? (
                    <>
                      {head(
                        t.tab === "word" ? title : `${title}${t.tab}`,
                        t.tab === "word" && as === "sheet" && atPeek,
                      )}
                      {body(t.tab)}
                    </>
                  ) : null}
                </RTabs.Content>
              ))}
            </div>
          </div>
        </div>
        {p.onClose ? (
          <button type="button" className="k-wc-close" aria-label="Close" onClick={p.onClose}>
            <X size={18} aria-hidden />
          </button>
        ) : null}
        <div ref={foot} className="k-wc-foot">
          <WordCardDetails value={as === "sheet" && sheet ? (entry ? sheet.expand : "held") : null}>
            {late ? (
              <WordCardFooter
                state={wordCardState({
                  entry: null,
                  error: null,
                  native: true,
                  busy: false,
                  canUndo: null,
                })}
                stateKey={wordId}
                onAct={() => {}}
              />
            ) : (
              p.footer
            )}
          </WordCardDetails>
        </div>
      </div>
    </RTabs.Root>
  );
}

/**
 * The sentence on the Word tab with the word marked in it; a tap opens it on its own tab. At the
 * peek it shows three lines.
 */
export function WordCardSentence({
  sentence,
  highlight: [from, to],
  english,
  onOpen,
  marks,
}: {
  sentence: string;
  /** Where the word starts and ends in the sentence. */
  highlight: readonly [number, number];
  english?: string | undefined;
  onOpen(): void;
  /** Words marked as grammar, in place of the one word's line. */
  marks?: readonly (readonly [number, number])[] | undefined;
}) {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const [a, b] of [...(marks?.length ? marks : [[from, to] as const])].sort(
    (x, y) => x[0] - y[0],
  )) {
    parts.push(
      sentence.slice(end, a),
      <mark key={a} data-grammar={marks?.length ? "" : undefined}>
        {sentence.slice(a, b)}
      </mark>,
    );
    end = b;
  }
  return (
    <button type="button" className="k-wc-sentence" onClick={onOpen}>
      <span className="k-wc-dutch" lang="nl">
        {parts}
        {sentence.slice(end)}
      </span>
      {english ? <span className="k-wc-english">{english}</span> : null}
      <span className="k-sr">Open the Sentence tab</span>
    </button>
  );
}
