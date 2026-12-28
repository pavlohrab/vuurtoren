/** Small display formatters shared by the screens. */
import { countText } from "@app/ui";

/** 0.734 -> "73%". */
export const pct = (v: number): string => `${Math.round(v * 100)}%`;

/** plural(1, "word") -> "1 word", plural(1234, "word") -> "1,234 words". */
export const plural = (n: number, one: string, many?: string): string =>
  countText(n, one, many ?? `${one}s`);

/** Names the file saved before words held twice were joined. */
export const savedBefore = (file: string): string =>
  `Your cards from before are saved in your Downloads folder as ${file}.`;

/** "12.3 MB" style size. */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const DAY_AND_YEAR = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "28 Sep", or "28 Sep 2026", in every browser. en-GB alone writes "28 Sept". */
export const shortDay = (at: number | Date, year = false): string =>
  (year ? DAY_AND_YEAR : DAY).format(at).replace("Sept", "Sep");

const RELATIVE = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["minute", 60],
  ["hour", 24],
  ["day", 7],
];

/**
 * A past moment in plain words: "just now", "5 minutes ago", "yesterday", then a date
 * ("12 Nov") after a week.
 */
export function relativeTime(ms: number, now = Date.now()): string {
  let v = Math.max(0, (now - ms) / 60_000);
  if (v < 1) return "just now";
  for (const [unit, next] of STEPS) {
    if (v < next) return RELATIVE.format(-Math.floor(v), unit);
    v /= next;
  }
  const d = new Date(ms);
  return shortDay(d, d.getFullYear() !== new Date(now).getFullYear());
}

/** A calendar date as its day and month: "2026-12-03" -> "3 December". */
export const dayMonth = (date: string): string =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

const UNITS: Record<string, [string, string]> = {
  m: ["min", "min"],
  h: ["hour", "hours"],
  d: ["day", "days"],
  mo: ["month", "months"],
  y: ["year", "years"],
};

/** "6d" as "6 days": the words of an interval (`formatInterval`). */
export function intervalWords(interval: string): string {
  const [, n, unit] = /^([\d.]+)\s?(mo|m|h|d|y)$/.exec(interval) ?? [];
  const name = unit ? UNITS[unit] : undefined;
  return name ? `${n} ${name[Number(n) === 1 ? 0 : 1]}` : interval;
}

/** What a Review button shows and says for when a card comes back: "10 min", said in full. */
export function comesBack(interval: string): { interval: string; spoken?: string } {
  const words = intervalWords(interval);
  const minutes = /^(\d+)m$/.exec(interval)?.[1];
  return minutes
    ? { interval: words, spoken: `${minutes} minute${minutes === "1" ? "" : "s"}` }
    : { interval: words };
}
