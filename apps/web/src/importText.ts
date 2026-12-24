/** What an import or a merge says when it is done (approved texts 19 to 28). */
import { plural, savedBefore } from "./format.js";

export interface ImportFacts {
  /** Cards of the file. */
  total: number;
  added: number;
  already: number;
  /** New reviews from Anki for cards that were here. */
  reviews: number;
  suspended: number;
  resumed: number;
  merged: number;
  dueEachDay: number | null;
  backup: string | null;
  /** A move from Anki: there is no file to name. */
  noFile?: boolean;
}

/** About how many cards are due each day, or null when they are few. */
export const dueEachDay = (mean: number): number | null =>
  mean >= 20 ? Math.round(mean / 10) * 10 : null;

export function mergedText(words: number, backup: string | null): string {
  if (!words) return "";
  const said =
    words === 1
      ? "1 of your words had two cards. Vuurtoren merged them, so the word has one card now."
      : `${plural(words, "word").replace(/ words$/, "")} of your words had two cards each. Vuurtoren merged them, so each word has one card now.`;
  return backup ? `${said} ${savedBefore(backup)}` : said;
}

/** The lines under the result of an import. */
export function importLines(f: ImportFacts): string[] {
  const lines: string[] = [];
  const got = f.reviews
    ? ` ${f.already === 1 ? "It" : "They"} got ${plural(f.reviews, "new review")} from Anki.`
    : "";
  if (f.total > 0 && f.already >= f.total) {
    const all = f.total === 1 ? "the card" : `all ${plural(f.total, "card")}`;
    lines.push(`You already have ${all}${f.noFile ? "" : " of this file"}.${got}`);
  } else if (f.already) {
    const some = plural(f.already, "card").replace(/ cards?$/, "");
    lines.push(`You already had ${some} of these cards.${got}`);
  }
  if (f.suspended) {
    const [are, them] = f.suspended === 1 ? ["is", "it"] : ["are", "them"];
    lines.push(
      `${plural(f.suspended, "card")} ${are} suspended in Anki, so Vuurtoren suspended ${them} too.`,
    );
  }
  if (f.resumed) {
    const [are, they] = f.resumed === 1 ? ["is", "it comes"] : ["are", "they come"];
    lines.push(
      `${plural(f.resumed, "card")} ${are} no longer suspended in Anki, so ${they} back in Vuurtoren too.`,
    );
  }
  if (f.dueEachDay !== null)
    lines.push(
      `In the next two weeks, about ${plural(f.dueEachDay, "card")} are due each day. Each day you get as many as fit in the minutes you chose.`,
    );
  if (f.merged) lines.push(mergedText(f.merged, f.backup));
  return lines;
}
