/**
 * Sort new words (`/words/sort?pile=&word=`): the head of the page around the cards of WordStack,
 * and the card of the word in the address.
 */
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeft, Search } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Button, PageHead, WordInspector } from "@app/ui";
import { useReaderAudio } from "../../audio/ReaderAudio.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { revealAboveSheet } from "../../shell/revealAboveSheet.js";
import { useShell } from "../../shell/ShellContext.js";
import { UpLink } from "../../shell/UpLink.js";
import { PracticeStepLine } from "../PracticeLadder.js";
import { dictionaryCard, useWordEntry } from "../reader/WordEntry.js";
import { useWordActions } from "../useWordActions.js";
import { askForSearch } from "./searchAsked.js";
import { OWN_LEVEL, parsePile } from "./wordPiles.js";
import { WordStack } from "./WordStack.js";
import "./sortWords.css";

export function SortWords() {
  const { pile, word } = useSearch({ from: "/words/sort" });
  const navigate = useNavigate();
  const { setInspectorOpen } = useShell();
  const go = (search: { pile?: string; word?: string }) =>
    void navigate({
      to: "/words/sort",
      search: { ...(pile ? { pile } : {}), ...(word ? { word } : {}), ...search },
      replace: true,
    });
  const open = (key: string) => {
    go({ word: key });
    setInspectorOpen(true);
    revealAboveSheet(null);
  };
  return (
    <div className="page sw" data-look="0.5">
      <PageHead
        title="Sort new words"
        line="Say which words you know already, so they are not taught again. Swipe right for “I know it”, left for “Keep learning”."
        back={
          <UpLink to="/words">
            <ArrowLeft size={16} aria-hidden /> Words
          </UpLink>
        }
        action={
          <Button
            variant="ghost"
            icon
            aria-label="Find a word"
            onClick={() => {
              askForSearch();
              void navigate({ to: "/words", replace: true });
            }}
          >
            <Search size={20} aria-hidden />
          </Button>
        }
      />
      <WordStack
        initialChoice={parsePile(pile)}
        ownLevel={pile === OWN_LEVEL}
        onChoose={(chosen) => go({ pile: chosen })}
        onOpen={open}
      />
      <OpenedWord word={word} onOpen={open} />
    </div>
  );
}

/** The card of the word in the address, in the shell's panel. */
function OpenedWord({ word, onOpen }: { word: string | undefined; onOpen: (key: string) => void }) {
  const services = useServices();
  const { inspectorEl, setInspectorAvailable, setInspectorOpen } = useShell();
  const inspect = useQuery({
    queryKey: ["inspect-word", word],
    queryFn: () => services.inspectWord(word!),
    enabled: Boolean(word),
  });
  const entry = word ? (inspect.data ?? null) : null;
  const dictionary = useWordEntry(entry?.lemma, entry?.pos ?? "");
  const audio = useReaderAudio();
  const actions = useWordActions("reading");

  useEffect(() => {
    setInspectorAvailable(Boolean(word));
    if (word) setInspectorOpen(true);
  }, [word, setInspectorAvailable, setInspectorOpen]);
  useEffect(() => () => setInspectorAvailable(false), [setInspectorAvailable]);

  if (!inspectorEl || !word) return null;
  return createPortal(
    <WordInspector
      entry={entry}
      loading={!entry && !inspect.isError}
      error={inspect.isError ? errorText(inspect.error) : null}
      onRetry={() => void inspect.refetch()}
      emptyText="Select a word to see its details."
      headerAction={audio.wordButton(entry)}
      card={
        entry
          ? dictionaryCard(
              entry,
              dictionary,
              audio.say,
              onOpen,
              null,
              <PracticeStepLine wordKey={entry.key} />,
              actions.senseStudy(entry),
            )
          : undefined
      }
      {...actions.props(entry)}
    />,
    inspectorEl,
  );
}
