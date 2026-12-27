import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Plus, Search } from "lucide-react";
import { type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import {
  ComputerFrameContext,
  motionAttr,
  NoticeLine,
  PageSheet,
  useMotion,
  useToast,
} from "@app/ui";
import { useFeel } from "../practice/feel.js";
import { useServices } from "../services/context.js";
import type { Shelf } from "../services/libraryTypes.js";
import type { TextListItem } from "../services/types.js";
import { SyncStoppedLine } from "../shell/DegradedIndicator.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { CoverDialog } from "./library/CoverDialog.js";
import { ContinueBand } from "./library/ContinueBand.js";
import { Covers } from "./library/Covers.js";
import { LibraryItem } from "./library/LibraryItem.js";
import { ShelfMotion } from "./library/ShelfMotion.js";
import { AddingShelf } from "./library/AddingShelf.js";
import { useLandedTexts, useTextImports } from "../services/textImports.js";
import { moveTexts } from "./library/moveTexts.js";
import { MoveToShelfDialog, ShelfNameDialog } from "./library/ShelfDialogs.js";
import {
  type ShelfRow,
  type SortKey,
  type SourceId,
  bySource,
  searchTexts,
  shelfRows,
  sortTexts,
} from "./library/shelving.js";
import { useBackClose } from "../shell/backStack.js";
import { useFirstVisit } from "../shell/firstVisit.js";
import { leaveThen } from "../shell/listMotion.js";
import { StoriesShelf } from "./library/StoriesShelf.js";
import { TodaySection } from "./library/TodaySection.js";
import { AnkiLine, LibraryNotes } from "./library/LibraryNotes.js";
import type { DropHow } from "./library/shelfDrop.js";
import { ShelfRowView } from "./library/ShelfRow.js";
import { ShelfPicker } from "./library/ShelfPicker.js";
import {
  LibrarySelectionBar,
  LibraryTools,
  type LibraryView,
  NoMatch,
} from "./library/LibraryTools.js";
import { DeleteDialogs } from "./library/DeleteDialogs.js";
import { type TextMenuActions, shelfMenu, textMenu } from "./library/textMenu.js";
import { TextDetailsDialog } from "./library/TextDetailsDialog.js";
import { readLastText, readLastTextAt } from "../lastText.js";
import "./library/library.css";
import "./library/libraryComputer.css";
import { ADD_TEXTS_ELSEWHERE, errorText } from "../services/errors.js";
import { plural } from "../format.js";
import { useAddTextOffered, useBrowserAppState } from "../platform/canAddTexts.js";
import { useAway } from "./library/useAway.js";
import { LibraryLoading } from "./library/LibraryLoading.js";
import { forgetTapped } from "./reader/tappedWords.js";

const VIEW_KEY = "vuurtoren.library.view";
const SORT_KEY = "vuurtoren.library.sort";
const PICK_KEY = "vuurtoren.library.shelf";

function readPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode: the choice lasts for this visit only.
  }
}

/**
 * Library: what there is to read. On a computer the text to continue stands in a band under the
 * head. Then the notes (on a computer only the update, and the others are in Your texts), then Stories for you (the bundled
 * stories, one level at a time), then Your texts: a bookshelf
 * of rows of covers (Also reading, the learner's shelves, To read, Finished) that scroll
 * sideways, or every text in a grid; search, sort, multi-select, and per-cover details, cover
 * and shelf actions. The day's story and
 * news with the earlier days close the page.
 */
export function Library() {
  const desk = useContext(ComputerFrameContext);
  // A phone without its server cannot prepare a text: its texts come from the computer.
  const offered = useAddTextOffered();
  const browser = useBrowserAppState();
  const away = useAway();
  const canAdd = offered && !away.away;
  const services = useServices();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();

  const [view, setView] = useState<LibraryView>(() =>
    readPref(VIEW_KEY, ["shelves", "all"], "shelves"),
  );
  const [shelfPick, setShelfPick] = useState<string>(() => {
    try {
      return localStorage.getItem(PICK_KEY) ?? "all";
    } catch {
      return "all";
    }
  });
  const pickShelf = (id: string) => {
    setShelfPick(id);
    writePref(PICK_KEY, id);
  };
  const [sort, setSort] = useState<SortKey>(() =>
    readPref(SORT_KEY, ["opened", "recent", "title", "coverage"], "opened"),
  );
  const [query, setQuery] = useState("");
  // The tools of Your texts (view, search, sort, shelves, select) wait behind one control.
  const [toolsOpen, setToolsOpen] = useState(false);
  const [source, setSource] = useState<SourceId>("all");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const [details, setDetails] = useState<TextListItem | null>(null);
  const [coverFor, setCoverFor] = useState<TextListItem | null>(null);
  const [shelving, setShelving] = useState<{ ids: string[]; label: string }>({
    ids: [],
    label: "",
  });
  const [naming, setNaming] = useState<{ open: boolean; shelf?: Shelf; textIds?: string[] }>({
    open: false,
  });
  const [pendingDelete, setPendingDelete] = useState<TextListItem | null>(null);
  const [shelfToDelete, setShelfToDelete] = useState<Shelf | null>(null);

  const importing = useTextImports().length;
  const adding = useLandedTexts().length + importing > 0;
  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    // Plans of older texts follow in the background: ask again until they are all there.
    refetchInterval: (q) => (q.state.data?.some((t) => t.planning) ? 1500 : false),
  });
  const shelves = useQuery({ queryKey: ["shelves"], queryFn: () => services.shelves() });
  // A drag is over when anything is dropped or let go, even if its cover moved away meanwhile.
  useEffect(() => {
    const end = () => document.querySelector(".library")?.removeAttribute("data-dragging");
    window.addEventListener("drop", end, true);
    window.addEventListener("dragend", end, true);
    return () => {
      window.removeEventListener("drop", end, true);
      window.removeEventListener("dragend", end, true);
    };
  }, []);
  const summary = useQuery({ queryKey: ["learner"], queryFn: () => services.learnerSummary() });

  const remove = useMutation({
    mutationFn: (id: string) => services.deleteText(id),
    onSuccess: async (_, id) => {
      forgetTapped(id);
      await qc.invalidateQueries({ queryKey: ["texts"] });
      toast("Text deleted");
    },
    onError: (e) => toast("Could not delete the text", errorText(e)),
  });
  const dropShelf = useMutation({
    mutationFn: (id: string) => services.deleteShelf(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["shelves"] });
      toast("Shelf deleted", "Its texts are still in Your texts.");
    },
    onError: (e) => toast("Could not delete the shelf", errorText(e)),
  });
  /** The texts a drop carries: a story joins your texts first (once), then it's a text too. */
  const droppedIds = async (ids: string[], how: DropHow): Promise<string[]> =>
    how.story ? [await services.openStory(how.story)] : ids;
  const moveTo = useMutation({
    // A drop moves the text: off every other shelf of yours it was on, wherever it came from.
    mutationFn: async (a: { shelf: { id: string; name: string }; ids: string[]; how: DropHow }) =>
      moveTexts(services, shelves.data ?? [], a.shelf.id, await droppedIds(a.ids, a.how)),
    onSuccess: async (undo, a) => {
      await Promise.all(
        ["shelves", "texts", "stories"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
      );
      toast(
        `Moved to “${a.shelf.name}”`,
        a.ids.length > 1 ? plural(a.ids.length, "text", "texts") : undefined,
        {
          label: "Undo",
          onAct: () => void undo().then(() => qc.invalidateQueries({ queryKey: ["shelves"] })),
        },
      );
    },
    onError: (e) => toast("Could not move the text", errorText(e)),
  });
  const shelve = useMutation({
    mutationFn: async (a: { shelf: { id: string; name: string }; ids: string[]; add: boolean }) => {
      if (a.add) await services.addToShelf(a.shelf.id, a.ids);
      else await services.removeFromShelf(a.shelf.id, a.ids);
    },
    onSuccess: async (_r, a) => {
      await qc.invalidateQueries({ queryKey: ["shelves"] });
      toast(
        a.add ? `Added to “${a.shelf.name}”` : `Removed from “${a.shelf.name}”`,
        a.ids.length > 1 ? plural(a.ids.length, "text", "texts") : undefined,
      );
    },
    onError: (e) => toast("Could not change the shelf", errorText(e)),
  });

  const all = useMemo(() => sortTexts(texts.data ?? [], sort), [texts.data, sort]);
  const found = useMemo(() => searchTexts(all, query), [all, query]);
  const ownShelves = useMemo(() => shelves.data ?? [], [shelves.data]);
  const rows = useMemo(
    () => shelfRows(all, ownShelves, readLastText(), readLastTextAt()),
    [all, ownShelves],
  );

  const needsAnki = summary.data != null && summary.data.lastSync === null && !summary.data.native;
  // Connect Anki stands under the head when that was known as the page was first drawn, and at the
  // page's end when it comes later, so nothing is pushed down.
  const [ankiLate, setAnkiLate] = useState<boolean>();
  if (away.known && ankiLate === undefined) setAnkiLate(summary.isPending);
  const searching = query.trim() !== "";
  // A sync may delete a selected text: it is not counted and not moved.
  const chosen = all.filter((t) => selected.has(t.id)).map((t) => t.id);
  /** The covers of these texts on the page, or only inside `within` (one shelf). */
  const leaving = (ids: string[], within = ".library") =>
    ids.flatMap((id) => [
      ...document.querySelectorAll(`${within} [data-leave-key="${CSS.escape(id)}"]`),
    ]);
  // Covers cascade in on the first visit only, and never after a filter, a sort or a search.
  const viewKey = [view, shelfPick, sort, query, source].join("\n");
  const first = useFirstVisit("library", viewKey);
  // Not when the system asks for less motion, and not with Movement off in Settings.
  const moves = useMotion(useFeel().movement);

  const toggleSelected = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  const open = (t: TextListItem) => {
    if (selecting) toggleSelected(t.id);
    else void navigate({ to: "/read/$textId", params: { textId: t.id } });
  };

  const menuActions: TextMenuActions = {
    open,
    words: (t) => void navigate({ to: "/read/$textId/words", params: { textId: t.id } }),
    unit: (cu) =>
      void navigate({
        to: "/courses/$courseId/$unit",
        params: { courseId: cu.courseId, unit: cu.unit },
      }),
    details: setDetails,
    cover: setCoverFor,
    move: (t) => setShelving({ ids: [t.id], label: `“${t.title}”` }),
    removeFromShelf: (t, row) => {
      const shelf = `[data-shelf-id="${CSS.escape(row.id)}"]`;
      void leaveThen(
        leaving([t.id], shelf),
        () => shelve.mutateAsync({ shelf: row, ids: [t.id], add: false }),
        moves,
      ).then(
        () => {
          // The menu's button went with the cover: the focus stays on this shelf.
          if (document.activeElement !== document.body) return;
          const next = ['.lib-open[tabindex="0"]', ".lib-shelf-menu"]
            .map((s) => document.querySelector<HTMLElement>(`${shelf} ${s}`))
            .find(Boolean);
          next?.focus({ preventScroll: true });
        },
        () => {},
      );
    },
    remove: setPendingDelete,
  };

  const item = (
    t: TextListItem,
    variant: "shelf" | "grid",
    row?: ShelfRow,
    extra: Partial<
      Pick<Parameters<typeof LibraryItem>[0], "tabIndex" | "onFocus" | "onKeyDown">
    > = {},
  ) => (
    <LibraryItem
      key={t.id}
      text={t}
      variant={variant}
      moves={moves}
      menu={textMenu(t, menuActions, row)}
      onToggle={() => toggleSelected(t.id)}
      selecting={selecting}
      selected={selected.has(t.id)}
      dragIds={() => (selected.has(t.id) ? chosen : [t.id])}
      fromShelf={row?.own ? row.id : undefined}
      onLongPress={
        selecting ? undefined : () => setShelving({ ids: [t.id], label: `“${t.title}”` })
      }
      {...extra}
    />
  );

  const grid = (list: TextListItem[]) => (
    <Covers className="shelf lib-grid" aria-label="All texts" first={first}>
      {list.map((t) => item(t, "grid"))}
    </Covers>
  );

  // In the All texts grid the tools stay open: the switch back to the shelves is there.
  const toolsShown = toolsOpen || selecting || searching || view === "all";
  // The picker on top: all shelves, or just one, so Library does not scroll so far.
  const picked = rows.some((r) => r.id === shelfPick) ? shelfPick : "all";
  // The texts are read for the first time, and will come on their shelves.
  const addingFirst = texts.isPending && !texts.isFetched && view !== "all";
  const failed = texts.isError ? (
    <ErrorNotice
      title="Your texts could not be loaded."
      error={texts.error}
      onRetry={() => void texts.refetch()}
    />
  ) : null;
  let body: ReactNode;
  if (texts.isPending) {
    const loading = <LibraryLoading key="loading" />;
    // The row stands where it will be with the texts, so a press on it is not lost as they come.
    body = addingFirst ? [<AddingShelf key="adding" />, loading] : loading;
  } else if (texts.isError) {
    // A computer has it in the sheet.
    body = desk ? null : failed;
  } else if (texts.data.length === 0) {
    // A text being added stands in AddingShelf above. The browser app has its line
    // above, and until that is known nothing is said.
    body =
      adding || browser !== "elsewhere" ? null : (
        <div className="lib-lone">
          <p>
            You have no texts of your own yet.
            {canAdd
              ? " Add a web page, a PDF, a photo of a page or a pasted text."
              : offered
                ? null
                : " On a phone you add them through your computer or a server."}
          </p>
          {canAdd ? (
            // The band has the filled button of a computer.
            <Link to="/import" className={`k-btn k-btn--${desk ? "secondary" : "primary"}`}>
              <Plus size={16} aria-hidden /> Add text
            </Link>
          ) : offered ? null : (
            <Link to="/settings" search={{ section: "devices" }} className="k-btn k-btn--secondary">
              Connect a server
            </Link>
          )}
        </div>
      );
  } else if (searching) {
    body = found.length ? (
      <>
        <p className="lib-count" role="status">
          {plural(found.length, "text matches", "texts match")}
        </p>
        {grid(found)}
      </>
    ) : (
      <NoMatch
        query={query.trim()}
        onClear={() => {
          setQuery("");
          document.getElementById("lib-search")?.focus();
        }}
      />
    );
  } else if (view === "all") {
    const shown = bySource(all, source);
    body = shown.length ? (
      grid(shown)
    ) : (
      <p className="lib-count" role="status">
        No texts from this source.
      </p>
    );
  } else {
    const shownRows = picked === "all" ? rows : rows.filter((r) => r.id === picked);
    const shelfViews = shownRows.map((row) => {
      const shelf = ownShelves.find((s) => s.id === row.id);
      return (
        <ShelfRowView
          key={row.id}
          row={row}
          first={first}
          renderItem={(t, extra) => item(t, "shelf", row, extra)}
          shelfMenu={
            shelf
              ? shelfMenu(shelf, {
                  rename: (s) => setNaming({ open: true, shelf: s }),
                  remove: setShelfToDelete,
                })
              : null
          }
          onDropTexts={shelf ? (ids, how) => moveTo.mutate({ shelf, ids, how }) : undefined}
        />
      );
    });
    // A text being added stands under the chips, above the shelves it will join.
    body = [<AddingShelf key="adding" />, ...shelfViews];
  }

  // The shelf row: always there, + New shelf last. A chip shows only its shelf, and ends a search.
  // The built-in stories have their own section above, not a chip.
  const picker =
    texts.data?.length && view !== "all" ? (
      <ShelfPicker
        rows={rows}
        shelves={ownShelves}
        picked={picked}
        onPick={(id) => {
          setQuery("");
          pickShelf(id);
        }}
        onMove={(shelf, ids, how) => moveTo.mutate({ shelf, ids, how })}
        onNewShelf={() => setNaming({ open: true })}
        onNewShelfDrop={(ids, how) =>
          void droppedIds(ids, how).then(
            (textIds) => setNaming({ open: true, textIds }),
            (e: unknown) => toast("Could not add the story", errorText(e)),
          )
        }
      />
    ) : addingFirst && adding ? (
      // The room of the chips.
      <div className="lib-picker" style={{ visibility: "hidden" }}>
        <span className="lib-chip">All shelves</span>
      </div>
    ) : null;

  const closeTools = () => {
    setToolsOpen(false);
    setQuery("");
    stopSelecting();
  };

  // Android's Back, as Esc: the selection first, then the search and its tools.
  useBackClose(selecting || searching || (toolsOpen && view !== "all"), () =>
    selecting ? stopSelecting() : closeTools(),
  );

  // In every other view of Your texts the row of a text being added stands first.
  const onShelves = Boolean(texts.data?.length) && !searching && view !== "all";
  const empty = texts.data?.length === 0 && !adding;
  const awayName = away.away ?? away.atOpen;
  const awayLine = awayName ? (
    <NoticeLine>
      Your {awayName} cannot be reached right now. What you read and practice is saved on this phone
      and syncs when it is back. You can add texts again then.
    </NoticeLine>
  ) : null;

  // On a computer they stand in Your texts, under the band and the stories. The update stands over them.
  const notes = (
    <>
      <SyncStoppedLine />
      {/* The server back: the line's room stays for this visit. */}
      {away.atOpen ? (
        <div style={away.away ? undefined : { visibility: "hidden" }}>{awayLine}</div>
      ) : null}

      <LibraryNotes
        needsAnki={needsAnki && ankiLate === false}
        only={desk ? "others" : undefined}
      />
    </>
  );

  return (
    <div
      className="page library"
      data-look="0.5"
      data-selecting={selecting ? "" : undefined}
      {...motionAttr(moves)}
    >
      <PageSheet
        title="Library"
        notice={desk ? failed : undefined}
        // Not before the texts are read: an empty Library has its Add text below. Its room is kept.
        action={
          canAdd ? (
            <Link
              to="/import"
              className="k-btn k-btn--secondary"
              style={texts.isPending || empty ? { visibility: "hidden" } : undefined}
            >
              <Plus size={16} aria-hidden /> Add text
            </Link>
          ) : undefined
        }
      >
        {desk ? <ContinueBand /> : null}

        {/* What stands under the head is drawn once it is known whether the server is away. */}
        {away.known ? (
          <>
            {desk ? <LibraryNotes only="update" /> : notes}

            <ShelfMotion texts={texts.data} viewKey={viewKey} moves={moves} />

            {/* The built-in stories: one entry for them. */}
            <StoriesShelf first={first} moves={moves} />

            <section className="lib-own" aria-labelledby="lib-own-h">
              <div className="lib-own-head">
                <h2 id="lib-own-h" className="k-section-title lib-own-title">
                  Your texts
                </h2>
                {desk ? picker : null}
                {/* In All texts the tools stay: the switch back to the shelves is in them. */}
                {texts.data?.length && view !== "all" ? (
                  <button
                    type="button"
                    className="lib-find"
                    aria-label="Search, sort and select"
                    aria-expanded={toolsShown}
                    aria-controls="lib-tools"
                    onClick={() => (toolsShown ? closeTools() : setToolsOpen(true))}
                  >
                    <Search size={18} aria-hidden />
                  </button>
                ) : null}
              </div>
              {browser === "alone" || browser === "server" ? (
                <p className="k-hint">{ADD_TEXTS_ELSEWHERE}</p>
              ) : null}
              {/* Texts still being prepared, or that failed, until they are ready or removed. */}
              {onShelves || addingFirst ? null : <AddingShelf />}
              {desk ? null : picker}
              {/* Search, sort and select open from the button at the end of the title row. */}
              {texts.data && texts.data.length > 0 && toolsShown ? (
                <LibraryTools
                  view={view}
                  onView={(v) => {
                    // The tools stay open under the finger that changed the view.
                    setToolsOpen(true);
                    setView(v);
                    writePref(VIEW_KEY, v);
                  }}
                  query={query}
                  onQuery={setQuery}
                  sort={sort}
                  onSort={(v) => {
                    setSort(v);
                    writePref(SORT_KEY, v);
                  }}
                  source={source}
                  onSource={setSource}
                  onNewShelf={() => setNaming({ open: true })}
                  onClose={() => {
                    closeTools();
                    document.querySelector<HTMLElement>(".lib-find")?.focus();
                  }}
                  selecting={selecting}
                  onToggleSelecting={() => (selecting ? stopSelecting() : setSelecting(true))}
                />
              ) : null}
              {desk ? <div className="lib-notes">{notes}</div> : null}

              {body}
            </section>

            {/* The story of the day and the news in easy Dutch (Dutch only, unless switched off). */}
            <TodaySection />
            {needsAnki && ankiLate ? <AnkiLine /> : null}
            {away.atOpen ? null : awayLine}
          </>
        ) : null}
      </PageSheet>

      {selecting ? (
        <LibrarySelectionBar
          count={chosen.length}
          onMove={() => setShelving({ ids: chosen, label: plural(chosen.length, "text", "texts") })}
          onDone={stopSelecting}
        />
      ) : null}

      <TextDetailsDialog look="0.5" text={details} onClose={() => setDetails(null)} />
      <CoverDialog text={coverFor} onClose={() => setCoverFor(null)} />
      <MoveToShelfDialog
        textIds={shelving.ids}
        label={shelving.label}
        shelves={ownShelves}
        onClose={() => setShelving({ ids: [], label: "" })}
      />
      <ShelfNameDialog
        open={naming.open}
        shelf={naming.shelf}
        {...(naming.textIds ? { textIds: naming.textIds } : {})}
        onClose={() => setNaming({ open: false })}
      />

      <DeleteDialogs
        text={pendingDelete}
        onCloseText={() => setPendingDelete(null)}
        onDeleteText={(id) => {
          // The cover fades and the rest close up; onError says when the delete fails.
          void leaveThen(leaving([id]), () => remove.mutateAsync(id), moves).catch(() => {});
        }}
        shelf={shelfToDelete}
        onCloseShelf={() => setShelfToDelete(null)}
        onDeleteShelf={(id) => dropShelf.mutate(id)}
      />
    </div>
  );
}
