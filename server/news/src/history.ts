// The themes of the stories already written, so the theme call can choose something new,
// and the previous day's news, so the picker does not repeat it.
// Kept in the job's work folder; a missing or broken file is an empty history.
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface StoryTheme {
  topic: string;
  plot: string;
}

export interface HistoryEntry extends StoryTheme {
  date: string;
}

export const HISTORY_FILE = "stories-history.json";
const KEEP = 60;

const isEntry = (e: unknown): e is HistoryEntry =>
  !!e &&
  typeof e === "object" &&
  ["date", "topic", "plot"].every((k) => typeof (e as Record<string, unknown>)[k] === "string");

/** The entries in the file, oldest first. */
export function readHistory(dir: string): HistoryEntry[] {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(dir, HISTORY_FILE), "utf8"));
    return Array.isArray(raw)
      ? raw.filter(isEntry).map(({ date, topic, plot }) => ({ date, topic, plot }))
      : [];
  } catch {
    return [];
  }
}

/** Adds the day's theme (replacing an earlier one of the same day) and keeps the last 60. */
export function recordTheme(dir: string, date: string, theme: StoryTheme): void {
  const list = readHistory(dir).filter((e) => e.date !== date);
  list.push({ date, topic: theme.topic, plot: theme.plot });
  list.sort((a, b) => a.date.localeCompare(b.date));
  const kept = list.slice(-KEEP);
  const target = join(dir, HISTORY_FILE);
  writeFileSync(`${target}.tmp`, `[\n${kept.map((e) => JSON.stringify(e)).join(",\n")}\n]\n`);
  renameSync(`${target}.tmp`, target);
}

/**
 * The event labels of the newest drafts file before `date` (the news shown now), or the news
 * titles of a file written before labels were kept. Nothing when there is no such file.
 */
export function readPreviousLabels(dir: string, date: string): string[] {
  try {
    const name = readdirSync(dir)
      .filter((f) => /^drafts-\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(7, 17) < date)
      .sort()
      .at(-1);
    if (!name) return [];
    const raw = JSON.parse(readFileSync(join(dir, name), "utf8")) as {
      labels?: unknown;
      items?: unknown;
    };
    const strings = (a: unknown[]) => a.filter((x): x is string => typeof x === "string");
    if (Array.isArray(raw.labels)) return strings(raw.labels);
    if (!Array.isArray(raw.items)) return [];
    return strings(
      raw.items.map((i: { kind?: unknown; title?: unknown } | null) =>
        i?.kind === "news" ? i.title : undefined,
      ),
    );
  } catch {
    return [];
  }
}
