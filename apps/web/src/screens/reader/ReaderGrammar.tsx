import { Link } from "@tanstack/react-router";
import { useReaderLeave } from "./readerReturn.js";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { GrammarTopic } from "@app/content";
import { AnchoredPopover, prefersLessMotion } from "@app/ui";
import { hasMouse } from "../../shell/isComputer.js";
import { inline } from "../Markdown.js";
import { isFrequent, type MarginMark } from "./grammarMarks.js";

/**
 * What an open margin mark shows: the topic, this sentence's note, a one-line rule, a link to
 * the topic page and "Show in the text" (marks the topic all through the text).
 */
function MarkCard({
  topic,
  note,
  onFocus,
}: {
  topic: GrammarTopic;
  note: string | undefined;
  onFocus: () => void;
}) {
  const leave = useReaderLeave();
  return (
    <div className="gmark-card" data-look="0.5">
      <p className="gmark-card-title">{topic.title}</p>
      <p className="gmark-card-level">{topic.level}</p>
      {note ? <p className="gmark-card-note">{note}</p> : null}
      <p className="gmark-card-rule">{inline(topic.summary)}</p>
      <div className="gmark-card-actions">
        <button type="button" className="k-btn k-btn--sm" onClick={onFocus}>
          Show in the text
        </button>
        <Link
          to="/grammar/$topic"
          params={{ topic: topic.id }}
          className="k-link"
          onClick={() => leave?.(topic.id)}
        >
          Open the topic
        </Link>
      </div>
    </div>
  );
}

export interface PickerTopic {
  topic: GrammarTopic;
  /** Hits in the whole text. */
  count: number;
}

/** ↓ goes from the search field into the topics, ↑ ↓ move among them and ↑ leads back. */
function onPickerKey(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("input, [role=option]"));
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  items[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
}

/**
 * The Show grammar picker (shown inside the reader's "…" menu): choose one topic to mark all
 * through the text. Suggested topics first (at the learner's level, recently used), then every
 * topic found in the text.
 */
export function GrammarTopics({
  topics,
  suggested,
  value,
  onChange,
  unavailable,
}: {
  topics: readonly PickerTopic[];
  suggested: readonly PickerTopic[];
  value: GrammarTopic | null;
  onChange: (topic: GrammarTopic | null) => void;
  unavailable?: boolean;
}) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  // It opens ready to type in. On a touch screen that would bring up the keyboard.
  useEffect(() => {
    if (hasMouse()) search.current?.focus({ preventScroll: true });
  }, []);
  const q = query.trim().toLowerCase();
  const match = (t: PickerTopic) =>
    q === "" || t.topic.title.toLowerCase().includes(q) || t.topic.id.includes(q);
  const shownSuggested = q ? [] : suggested;
  const shownAll = topics.filter(match);
  const item = (t: PickerTopic, group: string) => (
    <button
      key={`${group}-${t.topic.id}`}
      type="button"
      role="option"
      aria-selected={value?.id === t.topic.id}
      // Suggested lists the frequent topics last, and shows them quieter.
      data-freq={group === "s" && isFrequent(t.topic) ? "" : undefined}
      className="gpick-item"
      onClick={() => onChange(t.topic)}
    >
      <span className="gpick-item-title">{t.topic.title}</span>
      <span className="gpick-item-meta">
        <b>{t.topic.level}</b> {t.count}
      </span>
    </button>
  );
  return (
    <div className="gpick" data-look="0.5" onKeyDown={onPickerKey}>
      <label className="gpick-search">
        <Search size={16} aria-hidden />
        <input
          ref={search}
          className="k-input"
          type="search"
          value={query}
          placeholder="Search topics"
          aria-label="Search grammar topics"
          onChange={(e) => setQuery(e.target.value)}
          // Enter picks the first match.
          onKeyDown={(e) => {
            const first = shownAll[0];
            if (e.key === "Enter" && first) {
              e.preventDefault();
              onChange(first.topic);
            }
          }}
        />
      </label>
      <div className="gpick-list" role="listbox" aria-label="Grammar topics">
        {unavailable ? (
          <p className="gpick-empty">
            Grammar needs the server that prepares texts, and Vuurtoren can&rsquo;t reach it right
            now.
          </p>
        ) : null}
        {shownSuggested.length > 0 ? (
          <>
            <p className="gpick-group">Suggested</p>
            {shownSuggested.map((t) => item(t, "s"))}
          </>
        ) : null}
        {shownAll.length > 0 ? (
          <>
            <p className="gpick-group">{q ? "Matching" : "In this text"}</p>
            {shownAll.map((t) => item(t, "a"))}
          </>
        ) : !unavailable ? (
          <p className="gpick-empty">
            {q ? "No topic in this text matches." : "No grammar found in this text yet."}
          </p>
        ) : null}
      </div>
      {value ? (
        <button type="button" className="gpick-off" onClick={() => onChange(null)}>
          Stop showing grammar
        </button>
      ) : null}
    </div>
  );
}

/**
 * The active highlighting as a compact removable chip in the reader bar:
 * "Passive · 4 ‹ › ×". The topic name reopens the picker.
 */
const same = (a: object, b: object) =>
  Object.entries(a).every(([k, v]) => (b as Record<string, unknown>)[k] === v);

/** What the chip shows, and for 150 ms after it is closed what it showed, to fade out (F21). */
export function useLeaving<T extends object>(value: T | null): { shown: T | null; gone: boolean } {
  const [last, setLast] = useState(value);
  if (value && (!last || !same(value, last))) setLast(value);
  if (!value && last && prefersLessMotion()) setLast(null);
  const gone = !value && last !== null;
  useEffect(() => {
    if (!gone) return;
    const t = setTimeout(() => setLast(null), 150);
    return () => clearTimeout(t);
  }, [gone]);
  return { shown: value ?? last, gone };
}

export function FocusChip({
  topic,
  count,
  current,
  canStep,
  onStep,
  onClear,
  onChange,
  leaving = false,
}: {
  /** Closed: on its way out, and nothing in it can be pressed. */
  leaving?: boolean;
  topic: GrammarTopic;
  /** The hits on screen. */
  count: number;
  /** The hit jumped to, as an index among those on screen, or null. */
  current: number | null;
  /** ‹ › have a hit to go to, on screen or off it. */
  canStep: boolean;
  onStep: (dir: 1 | -1) => void;
  onClear: () => void;
  onChange: () => void;
}) {
  // The chip floats over the foot of the page: it goes above the line ‹ › led to and above the
  // book's button to practice, when it would cover them. The notes over it go up with it.
  const chip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = chip.current;
    if (!el) return;
    const stack = el.closest<HTMLElement>(".reader-bottom-body") ?? el;
    const place = () => {
      stack.style.removeProperty("translate");
      const box = stack.getBoundingClientRect();
      // All of the lines the hit is on: a place can run over two.
      const lines =
        current === null
          ? []
          : [...document.querySelectorAll(".k-reader .k-tok--spot-current")].map((hit) =>
              hit.getBoundingClientRect(),
            );
      // Scroll has room under its button. The book's can be on a page beside the screen.
      const button = document.querySelector(".book-flow .page-end .k-btn")?.getBoundingClientRect();
      const inTheWay = [
        ...(lines.length ? [{ top: Math.min(...lines.map((r) => r.top)), boxes: lines }] : []),
        ...(button && button.left < box.right && button.right > box.left
          ? [{ top: button.top, boxes: [button] }]
          : []),
      ].sort((a, b) => b.top - a.top);
      let up = 0;
      for (const { top, boxes } of inTheWay)
        if (boxes.some((r) => r.top < box.bottom + up && r.bottom > box.top + up))
          up = Math.floor(top - box.bottom) - 8;
      if (up) stack.style.setProperty("translate", `0 ${up}px`);
    };
    place();
    // Again while the text moves to it.
    document.addEventListener("scroll", place, true);
    document.addEventListener("transitionend", place, true);
    // And when a turned window cuts the book's pages again.
    const flow = document.querySelector(".book-flow");
    const cut =
      flow && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => place()) : null;
    if (flow) cut?.observe(flow);
    return () => {
      document.removeEventListener("scroll", place, true);
      document.removeEventListener("transitionend", place, true);
      cut?.disconnect();
      stack.style.removeProperty("translate");
    };
  });
  return (
    <div
      ref={chip}
      className="gfocus"
      role="group"
      aria-label="Show grammar"
      data-look="0.5"
      {...(leaving ? { "data-leaving": "", "aria-hidden": true, inert: true } : {})}
    >
      <button
        type="button"
        className="gfocus-topic"
        aria-label={`Show grammar: ${topic.title}. Change`}
        onClick={onChange}
      >
        {topic.title}
      </button>
      <span className="gfocus-count" role="status">
        <span aria-hidden>
          {count === 0 ? "none" : current === null ? count : `${current + 1}/${count}`}
        </span>
        <span className="k-sr">
          {count === 0
            ? "None on screen"
            : current === null
              ? `${count} on screen`
              : `${current + 1} of ${count} on screen`}
        </span>
      </span>
      {canStep ? (
        <>
          <button
            type="button"
            className="gfocus-btn"
            aria-label="Previous one"
            onClick={() => onStep(-1)}
          >
            <ChevronLeft size={20} aria-hidden />
          </button>
          <button
            type="button"
            className="gfocus-btn"
            aria-label="Next one"
            onClick={() => onStep(1)}
          >
            <ChevronRight size={20} aria-hidden />
          </button>
        </>
      ) : null}
      <button
        type="button"
        className="gfocus-btn"
        aria-label="Stop showing grammar (Esc)"
        onClick={onClear}
      >
        <X size={20} aria-hidden />
      </button>
    </div>
  );
}

/**
 * Where a margin mark's popover goes: under the line of the last marked word, from the reading
 * column's left edge, so the underlined words stay visible above it.
 */
function belowHits(tokens: readonly number[]): DOMRect {
  const reader = document.querySelector(".k-reader")?.getBoundingClientRect();
  let best: DOMRect | null = null;
  for (const i of tokens) {
    const r = document.querySelector(`.k-reader [data-i="${i}"]`)?.getBoundingClientRect();
    if (r && (!best || r.bottom > best.bottom)) best = r;
  }
  if (!best || !reader) return reader ?? new DOMRect();
  return new DOMRect(reader.left, best.top, 0, best.height);
}

/** The popover of the open margin mark. */
export function MarkPop({
  openMark,
  openMarkData,
  setOpenMark,
  chooseFocus,
}: {
  openMark: { sent: number; el: HTMLElement } | null;
  /** The open mark's topic and hits, or undefined when none is open. */
  openMarkData: MarginMark | undefined;
  setOpenMark: (open: null) => void;
  chooseFocus: (topic: GrammarTopic) => void;
}) {
  return (
    <AnchoredPopover
      anchor={openMarkData ? (openMark?.el ?? null) : null}
      onClose={() => setOpenMark(null)}
      label={openMarkData ? `Grammar: ${openMarkData.topic.title}` : "Grammar"}
      measure={() => belowHits(openMarkData?.hits.flatMap((h) => h.tokens) ?? [])}
      side="bottom"
      className="gmark-pop"
    >
      {openMarkData ? (
        <MarkCard
          topic={openMarkData.topic}
          note={openMarkData.hits[0]?.note}
          onFocus={() => chooseFocus(openMarkData.topic)}
        />
      ) : null}
    </AnchoredPopover>
  );
}
