import type { OutlineEntry } from "@app/core";
import type { ReadingView } from "../../services/types.js";
import { ContentsPanel } from "./annotations/ContentsPanel.js";
import { ContentsTab } from "./annotations/ContentsTab.js";
import { ExportButton } from "./annotations/ExportButton.js";
import { HighlightsTab } from "./annotations/HighlightsTab.js";
import { SearchField, SearchResults, searchStatus } from "./annotations/SearchBox.js";
import type { useAnnotations } from "./annotations/useAnnotations.js";
import { phoneWide } from "./useBars.js";
import type { useReaderContents } from "./useReaderContents.js";
import type { useReaderSearch } from "./useReaderSearch.js";

/** Contents, with Highlights and the search: a column on a computer, a sheet on a phone. */
export function ReaderPanel({
  data,
  book,
  outline,
  annotations,
  contentsOpen,
  setContentsOpen,
  contentsAt,
  contents: { contentsPages, currentHeading, jumpFromContents },
  canExport,
  find,
}: {
  data: ReadingView;
  book: boolean;
  outline: readonly OutlineEntry[];
  annotations: ReturnType<typeof useAnnotations>;
  contentsOpen: boolean;
  setContentsOpen: (open: boolean) => void;
  /** Where the focus goes as it opens. */
  contentsAt: "row" | "search";
  contents: Pick<
    ReturnType<typeof useReaderContents>,
    "contentsPages" | "currentHeading" | "jumpFromContents"
  >;
  canExport: boolean;
  find: ReturnType<typeof useReaderSearch>;
}) {
  const {
    searchQuery,
    setSearchQuery,
    search,
    flushSearch,
    searchAt,
    setSearchAt,
    setSearchMark,
    jumpToHit,
    hitPages,
  } = find;
  return (
    <>
      <ContentsPanel
        open={contentsOpen}
        onClose={() => setContentsOpen(false)}
        modal={phoneWide()}
        startAt={contentsAt}
        status={searchStatus(search)}
        search={
          <SearchField
            value={searchQuery}
            onChange={(q) => {
              setSearchQuery(q);
              setSearchAt(null);
              // Other words: the last jump's mark goes.
              setSearchMark(null);
            }}
            onEnter={() => {
              // What is typed now, not the search still waiting for the typing to stop.
              const first = flushSearch()?.groups[0]?.hits[0];
              if (first) jumpToHit(first);
            }}
          />
        }
        results={
          search ? (
            <SearchResults
              search={search}
              lang={data.text.lang}
              current={searchAt}
              {...(book ? { pageOf: (c: number) => hitPages.get(c) ?? null } : {})}
              onJump={jumpToHit}
            />
          ) : null
        }
        returnFocus={() =>
          document
            .querySelector<HTMLElement>(
              phoneWide() ? ".rbar-contents--phone" : ".rbar-contents--desk",
            )
            ?.focus({ preventScroll: true })
        }
        tabs={[
          {
            id: "contents",
            label: "Contents",
            panel: (
              <ContentsTab
                outline={outline}
                bookmarks={annotations.bookmarks}
                current={currentHeading}
                lang={data.text.lang}
                {...(book ? { pageOf: (c: number) => contentsPages.get(c) ?? null } : {})}
                onJump={jumpFromContents}
                onRemoveBookmark={(a) => annotations.remove([a], "You removed the bookmark.")}
              />
            ),
          },
          {
            id: "highlights",
            label: "Highlights",
            count: annotations.highlights.length,
            panel: (
              <HighlightsTab
                outline={outline}
                highlights={annotations.highlights}
                content={data.text.content}
                lang={data.text.lang}
                onJump={(c) => jumpFromContents(c, { word: true })}
                footer={
                  canExport ? (
                    <ExportButton
                      title={data.text.title}
                      outline={outline}
                      highlights={annotations.highlights}
                      content={data.text.content}
                    />
                  ) : undefined
                }
              />
            ),
          },
        ]}
      />
      {contentsOpen ? (
        <div className="contents-scrim" aria-hidden onClick={() => setContentsOpen(false)} />
      ) : null}
    </>
  );
}
