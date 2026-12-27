/**
 * Sort new words (`/words/sort?pile=&word=`): the head of the page for WordStack, and the card of the word in the address.
 * With `check` it was opened as Check your level, and says so.
 */
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeft, Search } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";
import { Button } from "@app/ui";
import { hasMouse } from "../../shell/isComputer.js";
import { UpLink } from "../../shell/UpLink.js";
import { useWordInspector } from "../useWordInspector.js";
import { askForSearch } from "./searchAsked.js";
import { OWN_LEVEL, parsePile } from "./wordPiles.js";
import { WordStack } from "./WordStack.js";
import "./sortWords.css";

const TOP_CARD = ".word-stack-card:not(.word-stack-card--under, .k-swipe-copy)";

export function SortWords() {
  const { pile, word, check } = useSearch({ from: "/words/sort" });
  const navigate = useNavigate();
  const go = (search: { pile?: string; word?: string | undefined }) => {
    const to = { pile, word, ...search };
    void navigate({
      to: "/words/sort",
      search: {
        ...(to.pile ? { pile: to.pile } : {}),
        ...(to.word ? { word: to.word } : {}),
        ...(check ? { check } : {}),
      },
      replace: true,
    });
  };
  const card = useOpenedWord(word, () => go({ word: undefined }));
  return (
    <div className="page sw" data-look="0.5">
      <WordStack
        head={(left) => ({
          title: check ? "Check your level" : "Sort new words",
          line: `Say which words you know already, so they are not taught again. ${
            hasMouse()
              ? `Press the right arrow key for “I know it”, the left arrow key for “${left}”.`
              : `Swipe right for “I know it”, left for “${left}”.`
          }`,
          back: (
            <UpLink to="/words">
              <ArrowLeft size={16} aria-hidden /> Words
            </UpLink>
          ),
          action: (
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
          ),
        })}
        initialChoice={parsePile(pile)}
        ownLevel={pile === OWN_LEVEL}
        onChoose={(chosen) => go({ pile: chosen })}
        onOpen={(key) => go({ word: key })}
      />
      {card}
    </div>
  );
}

/** The card of the word in the address: a sheet on a phone, the panel beside the page elsewhere. */
function useOpenedWord(word: string | undefined, onShut: () => void): ReactNode {
  const { openKey, current, portal } = useWordInspector("reading");
  useEffect(() => {
    // The card that was pressed gets the focus back.
    if (word) openKey(word, document.querySelector(TOP_CARD));
  }, [word, openKey]);
  // The card was shut: the address has no word then.
  const was = useRef(false);
  const shut = useEffectEvent(onShut);
  useEffect(() => {
    if (was.current && current === null) shut();
    was.current = current !== null;
  }, [current]);
  return portal;
}
