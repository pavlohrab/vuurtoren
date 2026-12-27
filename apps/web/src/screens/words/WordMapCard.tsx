/** The card beside the picture of the 5,000 words: one word, its state and what to do with it. */
import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import type { StarterWord } from "@app/anki";
import { AddToAnki, Button, Lit, useNativeMode, WordCardFooter, wordCardState } from "@app/ui";
import { useReaderAudio } from "../../audio/ReaderAudio.js";
import { OPENED } from "../../shell/pages.js";
import { useCardPress } from "../wordcard/useCardPress.js";
import { useCredited } from "../wordcard/useCredited.js";
import type { FieldWord } from "./levels.js";
import { useFieldCard } from "./useFieldCard.js";

/** An arrow that is held goes through many words a second, and only the last one is read. */
const PAUSE_MS = 120;

export function WordMapCard({
  at,
  listed,
  place,
  sayIt,
  fromPicture,
  onClose,
}: {
  at: FieldWord;
  /** The word as the starter list has it: it shows until the word itself is read. */
  listed: StarterWord | undefined;
  /** Where the word stands in the picture, in words. */
  place: string;
  /** True once for a word that was clicked. */
  sayIt: (key: string) => boolean;
  /** The picture has the focus, and says each word with its state. */
  fromPicture: boolean;
  onClose: () => void;
}) {
  const { key, rank } = at;
  const [asked, setAsked] = useState({ key, rank });
  const same = asked.key === key && asked.rank === rank;
  useEffect(() => {
    if (same) return;
    const t = setTimeout(() => setAsked({ key, rank }), PAUSE_MS);
    return () => clearTimeout(t);
  }, [same, key, rank]);

  const card = useFieldCard(asked);
  const entry = same && !card.error ? card.entry : null;
  const does = same ? card.actions : {};
  const nativeMode = useNativeMode();
  const native = nativeMode || entry?.anki.native === true;
  const credited = useCredited(entry);
  const audio = useReaderAudio();
  const { onAct } = useCardPress(does, card.retry);
  // The word that was answered: from then on its line says what became of it.
  const [acted, setActed] = useState<string | null>(null);
  if (acted !== null && acted !== key) setActed(null);
  const busy = !!does.busy || (card.rereading && !does.onUndo);

  // Until the word is read, the list's own. A merged word has another name there.
  const own = listed && listed.rank === rank ? listed : undefined;
  const article = entry ? entry.article : own?.article;
  const word = entry?.lemma ?? own?.word ?? key;
  const meaning = entry?.glosses[0] ?? own?.gloss;
  const sentence = entry ? entry.sentence : own?.sentence;
  const mark = entry ? entry.sentenceHighlight : own?.mark;
  const english = entry ? entry.sentenceTranslation : own?.translation;
  return (
    <>
      <div className="wp-nav">
        <span className="wp-meta">{place}</span>
        <Button
          variant="ghost"
          icon
          aria-label="Close the card"
          aria-keyshortcuts="Escape"
          title="Close the card (Esc)"
          onClick={onClose}
        >
          <X size={16} aria-hidden />
        </Button>
      </div>
      <div className="wmap-word">
        <div className="wmap-name">
          <h2 tabIndex={-1} lang="nl">
            {article ? `${article} ` : ""}
            {word}
          </h2>
          <span className="wmap-play">{audio.wordButton(entry, { key, isNew: sayIt })}</span>
        </div>
        <p className="wmap-mean">{meaning}</p>
        {sentence ? (
          <>
            <p className="wmap-sent" lang="nl">
              <Lit text={sentence} spans={mark ? [mark] : []} />
            </p>
            {english ? <p className="wp-meta">{english}</p> : null}
          </>
        ) : null}
      </div>
      <div className="wmap-foot">
        <WordCardFooter
          state={wordCardState({
            entry,
            error: same ? card.error : null,
            native,
            busy,
            canUndo: !does.onUndo ? null : does.undoLabel ? "known" : "added",
            meaning,
            deck: card.addDeck?.deck,
            credited,
          })}
          stateKey={key}
          onAct={(act) => {
            setActed(key);
            onAct(act);
          }}
          quiet={fromPicture && acted !== key}
          deck={
            card.addDeck ? (
              <AddToAnki {...card.addDeck} label="New cards go to" disabled={busy} />
            ) : undefined
          }
        />
        <Link to="/words" search={{ word: key }} state={OPENED} className="k-link k-link--sm">
          Open its card in Words
        </Link>
      </div>
    </>
  );
}
