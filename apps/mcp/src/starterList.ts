/** The starter list of this repository, for the article of a word's second meaning. */
import { readFile } from "node:fs/promises";
import { type StarterWord, unitWordWithListedArticle } from "@app/anki";
import type { UnitWord } from "@app/core";

const LIST = new URL("../../../content/starter/nl-5000.json", import.meta.url);
let list: Promise<StarterWord[]> | undefined;

/** A unit's words with the article of their own meaning; as they are stored without the list. */
export async function withArticles(words: readonly UnitWord[]): Promise<UnitWord[]> {
  list ??= readFile(LIST, "utf8").then(
    (text) => (JSON.parse(text) as { words: StarterWord[] }).words,
    () => [],
  );
  const all = await list;
  return words.map((w) => unitWordWithListedArticle(all, w));
}
