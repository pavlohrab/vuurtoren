// One day's run: pick the events, write each text with the app's story writer, check it
// against its facts, and keep what passes.
import {
  extractJson,
  generateStory,
  selectKnownLemmas,
  type AIProvider,
  type StoryDeps,
  type WordLite,
} from "@app/ai";
import type { LearnerModel } from "@app/core";
import { copiedRuns, numbersNotInFacts, slugify } from "./checks.js";
import { factsOf, type FeedItem } from "./feeds.js";
import type { HistoryEntry, StoryTheme } from "./history.js";
import { FACT_CHECK_PROMPT, newsRules, PICK_PROMPT, STORY_RULES, THEME_PROMPT } from "./prompts.js";

export interface NewsDraft {
  slug: string;
  title: string;
  content: string;
  kind: "news" | "story";
  level: "A2" | "B1";
  summary: string;
  sources: { name: string; title: string; url: string }[];
  /** ISO time of the newest source item. */
  published: string;
}

/** A text that did not pass: `why` is short, `details` holds the full check result. */
export interface Dropped {
  label: string;
  why: string;
  details?: string;
}

/** Why a text failed, as `writeEvent` gives it. */
export interface Drop {
  dropped: string;
  details?: string;
}

export interface DraftsFile {
  date: string;
  lang: "nl";
  model: string;
  items: NewsDraft[];
  dropped: Dropped[];
  /** The events of the news that passed: tomorrow's picker is told not to repeat them. */
  labels: string[];
  /** The story's theme, when a story was written: it goes into the stories history. */
  theme?: StoryTheme;
}

interface Band {
  model: LearnerModel;
  lite: WordLite[];
}

export interface StoryWriteDeps {
  provider: AIProvider;
  analyze: StoryDeps["analyze"];
  bands: { A2: Band; B1: Band };
}

/** The news is written at A2, with the A2 band. */
export type WriteDeps = StoryWriteDeps;

// The picker ranks up to 8 events; they are written in order until 5 pass.
const MAX_PICKED = 8;
const MAX_ITEMS = 5;
const MIN_FACT_WORDS = 40;
const MAX_COPIED = 0.15;
const MAX_NOTES = 500;
const COPY_NOTE = "Your text copied news wording. Use your own words.";
const MAX_WHY = 200;

const short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 3)}...` : s);

// The copy check of a text against the facts, and the drop it gives when it fails.
function copyCheck(t: { title: string; text: string }, facts: string): Drop | null {
  const c = copiedRuns(`${t.title}\n${t.text}`, facts);
  if (c.share <= MAX_COPIED) return null;
  const share = c.share.toFixed(2);
  const runs = c.runs.slice(0, 3).map((r) => `"${short(r, 40)}"`);
  return {
    dropped: short(`copied wording ${share}: ${runs.join("; ")}`, MAX_WHY),
    details: `copied ${share} > ${MAX_COPIED}; runs: ${c.runs.map((r) => `"${r}"`).join("; ")}`,
  };
}

// The numbers check of a text against the facts, and the drop it gives when it fails.
function numbersCheck(t: { title: string; text: string }, facts: string): Drop | null {
  const missing = numbersNotInFacts(`${t.title}\n${t.text}`, facts);
  if (!missing.length) return null;
  return {
    dropped: short(`number not in facts: ${missing.join(", ")}`, MAX_WHY),
    details: `numbers not in facts: ${missing.join(", ")}`,
  };
}

const numbersNote = (missing: string[]): string =>
  `Use only the numbers, times, dates, days and months the facts give. These are not in the facts: ${missing.join(", ")}`;

interface Claim {
  text: string;
  why: string;
}

// The rewrite note after a failed fact check. The instruction comes first, so the notes'
// length cut only ever shortens the list of claims.
const FACT_NOTE =
  "Fix these parts so the text says only what the facts say. Remove a claim the facts do not give. " +
  "When a part lost who says it or how sure it is, keep the sentence and restore who says it " +
  '("volgens", "wil", "naar verwachting"). The parts:';
const factNote = (claims: Claim[]): string =>
  `${FACT_NOTE} ${claims.map((c) => (c.why ? `${c.text} (${c.why})` : c.text)).join("; ")}`;

const claimDrop = (claims: Claim[]): Drop => ({
  dropped: short(`unsupported claim: ${claims.map((c) => c.text).join("; ")}`, MAX_WHY),
  details: `unsupported: ${claims.map((c) => (c.why ? `${c.text} (${c.why})` : c.text)).join("; ")}`,
});

/** `previous`: the event labels of the news shown now, which the picker should not repeat. */
export async function pickEvents(
  provider: AIProvider,
  pool: FeedItem[],
  previous: string[] = [],
): Promise<{ label: string; items: number[] }[] | null> {
  const listing = pool.map((i) => `[${i.id}] (${i.source}) ${i.title} - ${i.summary}`).join("\n");
  const yesterday = previous.length
    ? `\n\nYesterday's events:\n${previous.map((l) => `- ${l}`).join("\n")}`
    : "";
  const res = await provider.chat({
    system: { cached: PICK_PROMPT },
    messages: [{ role: "user", content: listing + yesterday }],
    json: true,
    maxTokens: 4096,
  });
  const raw = extractJson(res.text)?.["events"];
  if (!Array.isArray(raw)) return null; // not JSON, or no events list
  const known = new Set(pool.map((i) => i.id));
  const out: { label: string; items: number[] }[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const label = typeof e.label === "string" ? e.label.trim() : "";
    const ids: unknown[] = Array.isArray(e.items) ? e.items : [];
    const items = [
      ...new Set(ids.filter((n): n is number => typeof n === "number" && known.has(n))),
    ];
    if (label && items.length) out.push({ label, items });
  }
  return out.slice(0, MAX_PICKED);
}

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;
const firstSentence = (s: string) => s.match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? s;

export async function writeEvent(
  deps: WriteDeps,
  label: string,
  items: FeedItem[],
): Promise<NewsDraft | Drop> {
  const facts = factsOf(items);
  if (wordCount(facts) < MIN_FACT_WORDS) return { dropped: "thin facts" };

  const write = async (notes?: string) => {
    const r = await generateStory(
      {
        provider: deps.provider,
        analyze: deps.analyze,
        model: deps.bands.A2.model,
        threshold: 0.92,
      },
      {
        topic: label,
        length: "short",
        style: "news",
        vocabEstimate: 2000,
        knownLemmas: selectKnownLemmas(deps.bands.A2.lite, facts, 300),
        targetWords: [],
        mix: { learning: 0, fresh: 0.05 },
        checkDutch: true,
        extraRules: newsRules(facts),
        ...(notes ? { notes: notes.slice(0, MAX_NOTES) } : {}),
      },
    );
    return r.parseFailed ? null : { title: r.title, text: r.text };
  };
  // null: the answer could not be read, so the text is not trusted.
  const unsupported = async (t: { title: string; text: string }): Promise<Claim[] | null> => {
    const res = await deps.provider.chat({
      system: { cached: FACT_CHECK_PROMPT },
      messages: [
        {
          role: "user",
          content: `<facts>\n${facts}\n</facts>\n\n<text>\n${t.title}\n\n${t.text}\n</text>`,
        },
      ],
      json: true,
      maxTokens: 4096,
    });
    const list = extractJson(res.text)?.["unsupported"];
    if (!Array.isArray(list)) return null;
    return list
      .map((u): Claim =>
        typeof u === "string"
          ? { text: u, why: "" }
          : {
              text: u && typeof u.text === "string" ? u.text : "(unnamed)",
              why: u && typeof u.why === "string" ? u.why : "",
            },
      )
      .filter((c) => c.text);
  };

  try {
    let text = await write();
    if (!text) return { dropped: "invalid JSON from the writer" };

    // Numbers are checked in code before the AI fact check.
    const missing = numbersNotInFacts(`${text.title}\n${text.text}`, facts);
    if (missing.length) {
      text = await write(numbersNote(missing));
      if (!text) return { dropped: "invalid JSON from the writer" };
      const still = numbersCheck(text, facts);
      if (still) return still;
    }

    const BAD_CHECK = { dropped: "invalid JSON from the fact check" };
    let bad = await unsupported(text);
    if (!bad) return BAD_CHECK;
    if (bad.length) {
      text = await write(factNote(bad));
      if (!text) return { dropped: "invalid JSON from the writer" };
      const numbers = numbersCheck(text, facts);
      if (numbers) return numbers;
      const again = await unsupported(text);
      if (!again) return BAD_CHECK;
      if (again.length) return claimDrop(again);
    }

    if (copyCheck(text, facts)) {
      text = await write(
        "Your text copied the sources. Write every sentence in your own words, not the sources' sentences or long phrases.",
      );
      if (!text) return { dropped: "invalid JSON from the writer" };
      const still = copyCheck(text, facts) ?? numbersCheck(text, facts);
      if (still) return still;
      // The rewrite is new text: check its claims once more.
      bad = await unsupported(text);
      if (!bad) return BAD_CHECK;
      if (bad.length) return claimDrop(bad);
    }

    return {
      slug: slugify(text.title) || `item-${items[0]?.id ?? 0}`,
      title: text.title,
      content: text.text,
      kind: "news",
      level: "A2",
      summary: firstSentence(text.text),
      sources: items.map((i) => ({ name: i.source, title: i.title, url: i.url })),
      published: new Date(Math.max(...items.map((i) => i.published.getTime()))).toISOString(),
    };
  } catch (e) {
    return { dropped: `error: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120) };
  }
}

const asError = (e: unknown) =>
  `error: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120);

// Both levels: the band's size, the vocabulary estimate and the length.
const STORY_LEVELS = [
  { level: "A2", vocabEstimate: 2000, length: "medium" },
  { level: "B1", vocabEstimate: 3500, length: "long" },
] as const;

/**
 * The story of the day at A2 and B1. One theme call picks the topic, then A2 is written and
 * B1 follows from a summary of A2. A failure at one step never stops the other level.
 * The copy check is against `facts`, the day's feed; stories have no fact check.
 * `history` holds the themes already written; the theme call is asked for something else.
 */
export async function writeStory(
  deps: StoryWriteDeps,
  labels: string[],
  facts: string,
  date: string,
  history: HistoryEntry[] = [],
): Promise<{ items: NewsDraft[]; dropped: Dropped[]; theme?: StoryTheme }> {
  const items: NewsDraft[] = [];
  const dropped: Dropped[] = [];
  const dropBoth = (why: string) => {
    for (const l of STORY_LEVELS) dropped.push({ label: `story ${l.level}`, why });
  };

  // One short line per earlier story, newest first.
  const written = [...history]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((e) => `- ${e.topic}: ${e.plot}`);
  const ask =
    `Today's labels: ${labels.join("; ") || "(none)"}` +
    (written.length
      ? `\n\nAlready written, choose something different:\n${written.join("\n")}`
      : "");
  let theme: StoryTheme;
  try {
    const res = await deps.provider.chat({
      system: { cached: THEME_PROMPT },
      messages: [{ role: "user", content: ask }],
      json: true,
      maxTokens: 1024,
    });
    const j = extractJson(res.text);
    const topic = typeof j?.["topic"] === "string" ? j["topic"].trim() : "";
    const plot = typeof j?.["plot"] === "string" ? j["plot"].trim() : "";
    if (!topic || !plot) {
      dropBoth("invalid JSON from the theme");
      return { items, dropped };
    }
    theme = { topic, plot };
  } catch (e) {
    dropBoth(asError(e));
    return { items, dropped };
  }

  let a2Summary = theme.plot;
  for (const lv of STORY_LEVELS) {
    const label = `story ${lv.level}`;
    const band = deps.bands[lv.level];
    const write = async (notes: string) => {
      const r = await generateStory(
        { provider: deps.provider, analyze: deps.analyze, model: band.model, threshold: 0.92 },
        {
          topic: theme.topic,
          length: lv.length,
          style: "story",
          vocabEstimate: lv.vocabEstimate,
          knownLemmas: selectKnownLemmas(band.lite, `${theme.topic} ${theme.plot}`, 300),
          targetWords: [],
          mix: { learning: 0, fresh: 0.05 },
          checkDutch: true,
          extraRules: STORY_RULES,
          notes: notes.slice(0, MAX_NOTES),
        },
      );
      return r.parseFailed ? null : { title: r.title, text: r.text };
    };
    // B1 is written from what happened in A2; without A2 it has the theme's plot alone.
    const plotNotes = lv.level === "A2" ? theme.plot : a2Summary;
    try {
      let text = await write(plotNotes);
      if (!text) {
        dropped.push({ label, why: "invalid JSON from the writer" });
        continue;
      }
      if (copyCheck(text, facts)) {
        // The plot gives way so the instruction always fits in the notes.
        const plot = plotNotes.slice(0, MAX_NOTES - COPY_NOTE.length - 1);
        text = await write(`${plot} ${COPY_NOTE}`);
        if (!text) {
          dropped.push({ label, why: "invalid JSON from the writer" });
          continue;
        }
        const still = copyCheck(text, facts);
        if (still) {
          dropped.push({
            label,
            why: still.dropped,
            ...(still.details ? { details: still.details } : {}),
          });
          continue;
        }
      }
      if (lv.level === "A2") {
        const two =
          text.text
            .match(/[^.!?]+[.!?]+/g)
            ?.slice(0, 2)
            .join(" ")
            .trim() ?? "";
        a2Summary = `${theme.plot} ${two}`.trim().slice(0, MAX_NOTES);
      }
      items.push({
        slug: `verhaal-${date}-${lv.level.toLowerCase()}`,
        title: text.title,
        content: text.text,
        kind: "story",
        level: lv.level,
        summary: firstSentence(text.text),
        sources: [],
        published: `${date}T00:00:00.000Z`,
      });
    } catch (e) {
      dropped.push({ label, why: asError(e) });
    }
  }
  return items.length ? { items, dropped, theme } : { items, dropped };
}

export async function writeDay(
  deps: WriteDeps,
  pool: FeedItem[],
  meta: { date: string; model: string; history?: HistoryEntry[]; previous?: string[] },
): Promise<DraftsFile> {
  const file: DraftsFile = {
    date: meta.date,
    lang: "nl",
    model: meta.model,
    items: [],
    dropped: [],
    labels: [],
  };
  const labels: string[] = [];
  let events: { label: string; items: number[] }[] | null = null;
  try {
    events = await pickEvents(deps.provider, pool, meta.previous);
    if (!events) file.dropped.push({ label: "pick", why: "invalid JSON from the picker" });
  } catch (e) {
    file.dropped.push({ label: "pick", why: asError(e) });
  }
  const byId = new Map(pool.map((i) => [i.id, i]));
  const slugs = new Set<string>();
  for (const ev of events ?? []) {
    if (file.items.length >= MAX_ITEMS) break;
    labels.push(ev.label);
    const items = ev.items.flatMap((id) => byId.get(id) ?? []);
    const r = await writeEvent(deps, ev.label, items);
    if ("dropped" in r) {
      file.dropped.push({
        label: ev.label,
        why: r.dropped,
        ...(r.details ? { details: r.details } : {}),
      });
      continue;
    }
    // Two events can get the same title; the slug is part of the text id.
    let slug = r.slug;
    for (let n = 2; slugs.has(slug); n++) slug = `${r.slug}-${n}`;
    slugs.add(slug);
    file.items.push({ ...r, slug });
    file.labels.push(ev.label);
  }
  // The story does not depend on the news: it is tried when the news fails too.
  const s = await writeStory(deps, labels, factsOf(pool), meta.date, meta.history);
  file.items.push(...s.items);
  file.dropped.push(...s.dropped);
  if (s.theme) file.theme = s.theme;
  return file;
}
