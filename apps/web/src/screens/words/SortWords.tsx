/**
 * Sort new words (`/words/sort?pile=`): the head of the page around the cards of WordStack.
 */
import { Link } from "@tanstack/react-router";
import { ChevronLeft, Search } from "lucide-react";
import { Button, PageHead } from "@app/ui";
import type { Pile } from "./wordPiles.js";
import { WordStack } from "./WordStack.js";
import "./sortWords.css";

export function SortWords({
  pile,
  onChoose,
  onOpen,
  onFind,
}: {
  pile?: Pile | undefined;
  onChoose: (pile: Pile) => void;
  onOpen: (key: string) => void;
  onFind: () => void;
}) {
  return (
    <>
      <PageHead
        title="Sort new words"
        line="Say which words you know already, so they are not taught again. Swipe right for “I know it”, left for “Keep learning”."
        back={
          <Link to="/words" search={{ next: "1" }}>
            <ChevronLeft size={16} aria-hidden /> Words
          </Link>
        }
        action={
          <Button variant="ghost" icon aria-label="Find a word" onClick={onFind}>
            <Search size={20} aria-hidden />
          </Button>
        }
      />
      <WordStack initialChoice={pile} onChoose={onChoose} onOpen={onOpen} />
    </>
  );
}
