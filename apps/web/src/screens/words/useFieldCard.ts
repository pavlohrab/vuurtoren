/** The card beside the picture of the 5,000 words: one word of the starter list and its actions. */
import { useQuery } from "@tanstack/react-query";
import { type StarterWord, starterKey } from "@app/anki";
import type { InspectorEntry } from "@app/core";
import { useServices } from "../../services/context.js";
import { loadStarterWords } from "../../services/starterWords.js";
import { useWordActions } from "../useWordActions.js";
import type { FieldWord } from "./levels.js";
import { fromCard } from "./rowSentence.js";

/** The card of a word added in Vuurtoren keeps quotation marks in its sentence as HTML. */
function asRead(entry: InspectorEntry): InspectorEntry {
  const { text, span } = fromCard(entry.sentence, entry.sentenceHighlight);
  return { ...entry, sentence: text, sentenceHighlight: span! };
}

/**
 * A word that has no card yet shows what the starter list says of it, and a card made from here
 * keeps that English and sentence.
 */
function withListed(entry: InspectorEntry, w: StarterWord | undefined): InspectorEntry {
  if (!w || starterKey(w) !== entry.key) return entry;
  // A card with the list's sentence has the list's place too, which may be only a part of the word.
  if (w.mark && entry.sentence === w.sentence) return { ...entry, sentenceHighlight: w.mark };
  if (entry.anki.noteIds.length || entry.sentence) return entry;
  const out = { ...entry, glosses: [w.gloss, ...entry.glosses.filter((g) => g !== w.gloss)] };
  // Without one in the list, the dictionary's can be of another word: "het eten" for "to eat".
  if (!w.article) delete out.article;
  else if (!w.article.includes("/")) Object.assign(out, { article: w.article, pos: "NOUN" });
  if (w.sentence && w.mark) {
    out.sentence = w.sentence;
    out.sentenceHighlight = w.mark;
    if (w.translation) out.sentenceTranslation = w.translation;
  }
  return out;
}

export function useFieldCard(at: FieldWord | undefined) {
  const services = useServices();
  const actions = useWordActions("reading");
  const list = useQuery({
    queryKey: ["starter-words"],
    queryFn: loadStarterWords,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;
  const listed = at && list?.find((w) => w.rank === at.rank);
  const inspect = useQuery({
    // "inspect-word" first: the word actions read it again.
    queryKey: ["inspect-word", at?.key ?? null],
    queryFn: () => services.inspectWord(at!.key),
    enabled: !!at,
  });
  const entry = inspect.data && list ? withListed(asRead(inspect.data), listed) : null;
  return {
    /** The word as the starter list has it: there at once, before `entry` is read. */
    listed,
    /** The word's English (`glosses`), sentence and its place, and card. Null until it is read. */
    entry,
    /** Learn it is `onAddToAnki`, I know it `onMarkKnown`, and after either there is `onUndo`. */
    actions: actions.props(entry),
    error: inspect.isError ? inspect.error : null,
    retry: () => void inspect.refetch(),
  };
}
