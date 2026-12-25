/**
 * On a computer: the row of filters over the list, with the menus Levels and From texts, the search
 * and the "…". Under it one line says what is shown, or how many saved words wait.
 */
import { ChevronDown } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Popover } from "@app/ui";
import { useHasTexts, WordLevels, WordTexts } from "./WordLevels.js";
import { useViewCounts } from "./useWordRows.js";
import { WordChips, WordSearch } from "./WordFilters.js";
import { WordLines, WordMenuButton, type WordMenuProps } from "./WordMenu.js";
import { Waiting } from "./WordsWork.js";
import type { WordsPageProps } from "./WordsPage.js";
import "./wordsBar.css";

const num = new Intl.NumberFormat("en");

export function WordsBar({
  name,
  read,
  waiting,
  ...p
}: WordMenuProps & {
  /** What the list holds, in words. */
  name: string;
  /** The words are read, so their number is right. */
  read: boolean;
  /** Saved words can wait for a lesson. */
  waiting: boolean;
}) {
  const { params, setSearch, native, rows } = p;
  const counts = useViewCounts(true);
  const texts = useHasTexts(params);
  const bar = useRef<HTMLDivElement>(null);
  // A view starts from all its words, as its number says. A level and a text narrow what is shown.
  const narrow: WordsPageProps = {
    params,
    native,
    setSearch: (patch) => setSearch({ word: undefined, ...patch }),
  };
  const alone: WordsPageProps = {
    params,
    native,
    setSearch: (patch) =>
      setSearch({
        state: undefined,
        level: undefined,
        source: undefined,
        word: undefined,
        ...patch,
      }),
  };
  const narrowed = !!params.level || !!params.source || !!params.q;
  return (
    <div ref={bar} className="wb">
      <div className="wb-row">
        <WordChips {...alone} counts={counts} alone />
        <span className="wb-menus">
          <Menu label="Levels" on={!!params.level}>
            {(close) => <WordLevels {...closing(narrow, close)} as="column" />}
          </Menu>
          {texts ? (
            <Menu label="From texts" on={!!params.source}>
              {(close) => <WordTexts {...closing(narrow, close)} as="column" />}
            </Menu>
          ) : null}
        </span>
        <WordSearch {...p} desk />
        <span className="wm-acts">
          <WordMenuButton {...p} />
        </span>
      </div>
      <WordLines {...p} />
      <div className="wb-line">
        <span role="status" className={narrowed ? "wp-meta" : "k-sr"}>
          {read ? (
            <>
              {num.format(rows.length)} {rows.length === 1 ? "word" : "words"}
              {params.level || params.source ? `, ${name}` : null}
            </>
          ) : null}
        </span>
        {/* An empty list has this button itself. */}
        {narrowed && rows.length ? (
          <button
            type="button"
            className="k-link k-link--sm"
            onClick={() => {
              alone.setSearch({ q: undefined });
              // This button goes, and All says what is shown now.
              bar.current?.querySelector<HTMLElement>(".wf-chips button")?.focus();
            }}
          >
            Show all words
          </button>
        ) : null}
        {waiting && !narrowed ? <Waiting /> : null}
      </div>
    </div>
  );
}

const closing = (p: WordsPageProps, close: () => void): WordsPageProps => ({
  ...p,
  setSearch: (patch) => {
    close();
    p.setSearch(patch);
  },
});

function Menu({
  label,
  on,
  children,
}: {
  label: string;
  /** Something of it narrows the list. */
  on: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label={label}
      className="wb-pop"
      trigger={
        <button type="button" className="wb-menu" data-on={on ? "" : undefined}>
          {label}
          <ChevronDown size={14} aria-hidden />
        </button>
      }
    >
      {children(() => setOpen(false))}
    </Popover>
  );
}
