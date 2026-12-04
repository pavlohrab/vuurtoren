// The themes of the stories already written, so the theme call can choose something new.
// Kept in the job's work folder; a missing or broken file is an empty history.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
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
