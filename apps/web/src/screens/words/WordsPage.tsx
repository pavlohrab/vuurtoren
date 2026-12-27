/**
 * Words: the words a person has. The goal of the level, then what there is to do with them, then
 * the list and the levels.
 */
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { starterLevelOf } from "@app/anki";
import { type ReactNode, useCallback, useContext, useState } from "react";
import {
  ComputerFrameContext,
  NoticeLine,
  PageSheet,
  useNativeMode,
  useNativeModeKnown,
} from "@app/ui";
import { currentDevice } from "../../platform/index.js";
import { useServices } from "../../services/context.js";
import { useStoppedSync } from "../../shell/DegradedIndicator.js";
import { useHadNoList } from "../today/useHadNoList.js";
import { useListName } from "./useListName.js";
import { WordFilters } from "./WordFilters.js";
import { CheckLevel, useCardsSearch, WordLevels, WordTexts } from "./WordLevels.js";
import { WordList } from "./WordList.js";
import { WordMenu, WordMenuButton } from "./WordMenu.js";
import { WordsBar } from "./WordsBar.js";
import { WordsColumns } from "./WordsColumns.js";
import { readColumns, type WordRow, type WordsSearch, parseView } from "./wordsList.js";
import { useChoosing, WordSelection } from "./WordSelection.js";
import { WordTiles } from "./WordTiles.js";
import { HeadWork, Work } from "./WordsWork.js";
import "./wordsPage.css";

/** What the page gives each of its parts. */
export interface WordsPageProps {
  params: WordsSearch;
  setSearch: (patch: Partial<Record<keyof WordsSearch, string | undefined>>) => void;
  native: boolean;
}

const EMPTY =
  "You have no words yet. A word appears here when you tap it in a text or practice it in a lesson.";
export const IN_ANKI = "You study your cards in Anki. Words you add go to your Anki deck.";
const ON_THE_COMPUTER =
  "Your words are in Anki on your computer. The words you saved on this phone are kept, and you see them again if you move your Anki words to Vuurtoren. On your computer, open Settings → Cards and new words and press Move my words.";

export function WordsPage() {
  const services = useServices();
  const navigate = useNavigate();
  const params: WordsSearch = useSearch({ strict: false });
  const native = useNativeMode();
  const known = useNativeModeKnown();
  // Until the profile is read, the last visit says whether the rows are to be there.
  const hadNone = useHadNoList();
  const anki = known ? !native : hadNone;
  const mode = anki ? "anki" : "own";
  const stopped = useStoppedSync();
  const desk = useContext(ComputerFrameContext);
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  const [columns, setColumns] = useState(readColumns);
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);
  const [{ rows, read }, setListed] = useState<{ rows: WordRow[]; read: boolean }>({
    rows: [],
    read: false,
  });
  const onRows = useCallback((rows: WordRow[], read: boolean) => setListed({ rows, read }), []);
  const choosing = useChoosing(rows, selected);
  // Another view, level or text is another list: the choice does not go along, and does not return.
  const shown = JSON.stringify([parseView(params.state), params.level, params.source]);
  const [chosenIn, setChosenIn] = useState(shown);
  if (chosenIn !== shown) {
    setChosenIn(shown);
    setSelected(null);
  }
  const setSearch: WordsPageProps["setSearch"] = (patch) =>
    void navigate({
      to: "/words",
      search: { ...params, ...patch } as Record<string, string>,
      replace: true,
      // The entry stays the one that a link opened, so Back still leads there.
      state: true,
    });
  const parts: WordsPageProps = { params, setSearch, native };
  // A word's card over the list has its own entry, so the browser's Back closes the card.
  const { history } = useRouter();
  const list = JSON.stringify(
    Object.entries(params)
      .filter(([k, v]) => k !== "word" && v !== undefined)
      .sort(),
  );
  const openCard = (word: string) =>
    history.location.state.cardOver !== undefined
      ? setSearch({ word })
      : void navigate({
          to: "/words",
          search: { ...params, word } as Record<string, string>,
          state: (s) => ({ ...s, cardOver: list }),
        });
  const cardClosed = () => {
    if (params.word === undefined) return;
    if (history.location.state.cardOver === list) history.back();
    else setSearch({ word: undefined });
  };
  const { name } = useListName(params);

  const none = useQuery({
    queryKey: ["words", "none"],
    queryFn: async () =>
      (await services.words({ limit: 1 })).length === 0 &&
      (await services.wordsToDecide({ limit: 1, countOnly: true })).length === 0,
  });
  // A phone without Anki of its own, beside a computer that has it: its own cards are kept.
  const keptHere = useQuery({
    queryKey: ["words", "kept-on-phone"],
    queryFn: async () =>
      (await services.ankiStatus()).state === "not-running" &&
      // The starter words are cards too, and no one saved them.
      (await services.nativeDecks()).some((d) => d.total > 0 && starterLevelOf(d.name) === null),
    enabled: known && !native && currentDevice().kind === "android",
  });

  if (none.data) return <NoWords stopped={stopped} />;

  const menu = {
    ...parts,
    desk,
    rows,
    columns,
    onColumns: setColumns,
    chosenItems: selected ? choosing.items : null,
    onSelectAll: () => setSelected((now) => new Set([...(now ?? []), ...rows.map((r) => r.key)])),
  };
  const listAt = (cols: number) => (
    <WordList
      {...parts}
      desk={desk ? { card: cols > 1, slot, name } : undefined}
      columns={columns}
      selected={selected}
      onSelect={(key, on) =>
        setSelected((now) => {
          const next = new Set(now);
          if (on) next.add(key);
          else next.delete(key);
          // The boxes are always there on a computer, so with none ticked it is over.
          return desk && !next.size ? null : next;
        })
      }
      onOpen={openCard}
      onClosed={cardClosed}
      onRows={onRows}
    />
  );
  const choice = selected ? (
    <WordSelection
      chosen={choosing.chosen}
      deck={choosing.deck}
      desk={desk}
      // The row of filters scrolls away, and this bar stays.
      menu={desk ? <WordMenuButton {...menu} /> : null}
      onDone={(done) =>
        setSelected((now) => {
          const left = [...(now ?? [])].filter((key) => done && !done.includes(key));
          return left.length ? new Set(left) : null;
        })
      }
    />
  ) : null;

  return (
    <div className="page wp" data-look="0.5">
      <PageSheet
        title="Words"
        line={known && !native ? (keptHere.data ? ON_THE_COMPUTER : IN_ANKI) : undefined}
        action={desk && !anki ? <HeadWork read={known} /> : undefined}
        notice={<Stopped stopped={stopped} />}
        next={<WordTiles key={mode} anki={anki} wide read={known} />}
        phone={
          anki ? <WordTiles key={mode} anki wide={false} read={known} /> : <Work read={known} />
        }
      >
        {desk ? <WordsBar {...menu} name={name} read={read} waiting={known && native} /> : null}
        <WordsColumns>
          {(cols) =>
            desk ? (
              <>
                <Middle labelled={false}>
                  {listAt(cols)}
                  {choice}
                </Middle>
                {cols > 1 ? <div ref={setSlot} className="wp-card" /> : null}
              </>
            ) : (
              <>
                <Middle labelled>
                  <WordFilters {...parts} />
                  <CheckLevel {...parts} />
                  {/* A person has thousands of words, so the levels stand over them. */}
                  <WordLevels {...parts} as="folds" />
                  <WordMenu {...menu} onSelect={() => setSelected(new Set())} />
                  {listAt(cols)}
                  <WordTexts {...parts} as="folds" />
                  {choice}
                </Middle>
              </>
            )
          }
        </WordsColumns>
      </PageSheet>
    </div>
  );
}

/** The list with what stands over it. */
function Middle({ labelled, children }: { labelled: boolean; children: ReactNode }) {
  return (
    <section className="wp-mid" aria-labelledby={labelled ? "wp-words-h" : undefined}>
      {labelled ? (
        <h2 id="wp-words-h" className="k-sr">
          Your words
        </h2>
      ) : null}
      {children}
    </section>
  );
}

type Stop = ReturnType<typeof useStoppedSync>;

function Stopped({ stopped }: { stopped: Stop }) {
  return stopped ? (
    <NoticeLine action={{ label: "Open Your devices", onAct: stopped.open }}>
      {stopped.message}
    </NoticeLine>
  ) : null;
}

/** The page of a person without words: one sentence and one button. */
function NoWords({ stopped }: { stopped: Stop }) {
  const cards = useCardsSearch();
  const start = (
    <>
      <p className="wp-lone">{EMPTY}</p>
      <Link to="/words/sort" search={cards} className="k-btn k-btn--primary">
        Check your level
      </Link>
    </>
  );
  return (
    <div className="page wp wp-none" data-look="0.5">
      <PageSheet title="Words" notice={<Stopped stopped={stopped} />} next={start} phone={start} />
    </div>
  );
}
