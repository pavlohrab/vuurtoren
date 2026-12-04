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
import { copiedShare, slugify } from "./checks.js";
import { factsOf, type FeedItem } from "./feeds.js";
import { FACT_CHECK_PROMPT, newsRules, PICK_PROMPT } from "./prompts.js";

export interface NewsDraft {
  slug: string;
  title: string;
  content: string;
  level: "A2";
  summary: string;
  sources: { name: string; title: string; url: string }[];
  /** ISO time of the newest source item. */
  published: string;
}

export interface DraftsFile {
  date: string;
  lang: "nl";
  model: string;
  items: NewsDraft[];
  dropped: { label: string; why: string }[];
}

interface Band {
  model: LearnerModel;
  lite: WordLite[];
}

export interface WriteDeps {
  provider: AIProvider;
  analyze: StoryDeps["analyze"];
  band: Band;
}

// The picker ranks up to 8 events; they are written in order until 5 pass.
const MAX_PICKED = 8;
const MAX_ITEMS = 5;
const MIN_FACT_WORDS = 40;
const MAX_COPIED = 0.1;
const MAX_NOTES = 500;

export async function pickEvents(
  provider: AIProvider,
  pool: FeedItem[],
): Promise<{ label: string; items: number[] }[] | null> {
  const listing = pool.map((i) => `[${i.id}] (${i.source}) ${i.title} - ${i.summary}`).join("\n");
  const res = await provider.chat({
    system: { cached: PICK_PROMPT },
    messages: [{ role: "user", content: listing }],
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
): Promise<NewsDraft | { dropped: string }> {
  const facts = factsOf(items);
  if (wordCount(facts) < MIN_FACT_WORDS) return { dropped: "thin facts" };

  const write = async (notes?: string) => {
    const r = await generateStory(
      { provider: deps.provider, analyze: deps.analyze, model: deps.band.model, threshold: 0.92 },
      {
        topic: label,
        length: "short",
        style: "news",
        vocabEstimate: 2000,
        knownLemmas: selectKnownLemmas(deps.band.lite, facts, 300),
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
  const unsupported = async (t: { title: string; text: string }): Promise<string[] | null> => {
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
      .map((u) =>
        typeof u === "string" ? u : u && typeof u.text === "string" ? u.text : "(unnamed)",
      )
      .filter(Boolean);
  };

  try {
    let text = await write();
    if (!text) return { dropped: "invalid JSON from the writer" };

    const BAD_CHECK = { dropped: "invalid JSON from the fact check" };
    let bad = await unsupported(text);
    if (!bad) return BAD_CHECK;
    if (bad.length) {
      text = await write(
        `Your text claimed things the facts do not support: ${bad.join("; ")}. Remove them and use only the facts.`,
      );
      if (!text) return { dropped: "invalid JSON from the writer" };
      const again = await unsupported(text);
      if (!again) return BAD_CHECK;
      if (again.length) return { dropped: "unsupported claim" };
    }

    const copied = (t: { title: string; text: string }) =>
      copiedShare(`${t.title}\n${t.text}`, facts) > MAX_COPIED;
    if (copied(text)) {
      text = await write(
        "Your text copied the sources. Write every sentence in your own words, not the sources' sentences or long phrases.",
      );
      if (!text) return { dropped: "invalid JSON from the writer" };
      if (copied(text)) return { dropped: "copied wording" };
      // The rewrite is new text: check its claims once more.
      bad = await unsupported(text);
      if (!bad) return BAD_CHECK;
      if (bad.length) return { dropped: "unsupported claim" };
    }

    return {
      slug: slugify(text.title) || `item-${items[0]?.id ?? 0}`,
      title: text.title,
      content: text.text,
      level: "A2",
      summary: firstSentence(text.text),
      sources: items.map((i) => ({ name: i.source, title: i.title, url: i.url })),
      published: new Date(Math.max(...items.map((i) => i.published.getTime()))).toISOString(),
    };
  } catch (e) {
    return { dropped: `error: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120) };
  }
}

export async function writeDay(
  deps: WriteDeps,
  pool: FeedItem[],
  meta: { date: string; model: string },
): Promise<DraftsFile> {
  const file: DraftsFile = {
    date: meta.date,
    lang: "nl",
    model: meta.model,
    items: [],
    dropped: [],
  };
  let events: { label: string; items: number[] }[] | null;
  try {
    events = await pickEvents(deps.provider, pool);
  } catch (e) {
    file.dropped.push({
      label: "pick",
      why: `error: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120),
    });
    return file;
  }
  if (!events) {
    file.dropped.push({ label: "pick", why: "invalid JSON from the picker" });
    return file;
  }
  const byId = new Map(pool.map((i) => [i.id, i]));
  const slugs = new Set<string>();
  for (const ev of events) {
    if (file.items.length >= MAX_ITEMS) break;
    const items = ev.items.flatMap((id) => byId.get(id) ?? []);
    const r = await writeEvent(deps, ev.label, items);
    if ("dropped" in r) {
      file.dropped.push({ label: ev.label, why: r.dropped });
      continue;
    }
    // Two events can get the same title; the slug is part of the text id.
    let slug = r.slug;
    for (let n = 2; slugs.has(slug); n++) slug = `${r.slug}-${n}`;
    slugs.add(slug);
    file.items.push({ ...r, slug });
  }
  return file;
}
