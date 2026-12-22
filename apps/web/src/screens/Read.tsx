import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  BookOpen,
  FolderPlus,
  GraduationCap,
  ImageIcon,
  Library as LibraryIcon,
  ListChecks,
  MinusCircle,
  Pencil,
  Plus,
  SquareCheck,
  Trash2,
  Search,
} from "lucide-react";
import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Button, Dialog, EmptyState, Input, Select, Skeleton, useToast } from "@app/ui";
import { useServices } from "../services/context.js";
import type { Shelf } from "../services/libraryTypes.js";
import type { TextListItem } from "../services/types.js";
import { PageHeader } from "../shell/PageHeader.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { CoverDialog } from "./library/CoverDialog.js";
import { DRAG_TYPE, FROM_SHELF_TYPE, LibraryItem, STORY_TYPE } from "./library/LibraryItem.js";
import { AddingShelf } from "./library/AddingShelf.js";
import { useTextImports } from "../services/textImports.js";
import { type MenuItem, MenuButton } from "./library/MenuButton.js";
import { moveTexts } from "./library/moveTexts.js";
import { MoveToShelfDialog, ShelfNameDialog } from "./library/ShelfDialogs.js";
import {
  SORT_LABEL,
  SOURCES,
  type ShelfRow,
  type SortKey,
  type SourceId,
  bySource,
  courseUnitOf,
  searchTexts,
  shelfRows,
  sortTexts,
} from "./library/shelving.js";
import { useFirstVisit } from "../shell/firstVisit.js";
import { leaveThen } from "../shell/listMotion.js";
import { NewerSynced } from "./library/NewerSynced.js";
import { StoriesShelf } from "./library/StoriesShelf.js";
import { TodaySection } from "./library/TodaySection.js";
import { TodayStrip } from "./library/TodayStrip.js";
import { SupportCard } from "./library/SupportCard.js";
import { UpdateCard } from "./library/UpdateCard.js";
import { TextDetailsDialog } from "./library/TextDetailsDialog.js";
import { readLastText, readLastTextAt } from "../lastText.js";
import "./library/library.css";
import { ADD_TEXTS_ELSEWHERE, errorText } from "../services/errors.js";
import { plural } from "../format.js";
import { useBrowserAppAlone, useAddTextOffered } from "../platform/canAddTexts.js";

type View = "shelves" | "all";
const VIEW_KEY = "vuurtoren.library.view";
const SORT_KEY = "vuurtoren.library.sort";
const PICK_KEY = "vuurtoren.library.shelf";
/** The shelf row's Stories chip: the story shelves alone. */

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

/** Ids carried by a drag of covers in Your texts, or null for anything else. */
function draggedIds(e: DragEvent): string[] | null {
  try {
    const ids = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as unknown;
    return Array.isArray(ids) && ids.every((x) => typeof x === "string") ? ids : null;
  } catch {
    return null;
  }
}

/**
 * How a cover was dropped on a shelf: from which shelf, or a story (its slug, no text yet).
 * A drop moves it.
 */
interface DropHow {
  from: string | null;
  story?: string;
}

/** Drag-and-drop handlers for a shelf (its row, or its chip in the picker). */
export function shelfDrop(
  onDrop: (ids: string[], how: DropHow) => void,
  setOver: (on: boolean) => void,
) {
  return {
    onDragOver: (e: DragEvent) => {
      const types = e.dataTransfer.types;
      if (!types.includes(DRAG_TYPE) && !types.includes(STORY_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      setOver(false);
      const story = e.dataTransfer.getData(STORY_TYPE);
      if (story) {
        e.preventDefault();
        onDrop([], { from: null, story });
        return;
      }
      const ids = draggedIds(e);
      if (!ids?.length) return;
      e.preventDefault();
      onDrop(ids, { from: e.dataTransfer.getData(FROM_SHELF_TYPE) || null });
    },
  };
}

/**
 * Read: the landing page. Today on top (the text to continue, what is due today), then
 * Stories for you (the bundled stories, the learner's level first), then Your texts: a bookshelf
 * of rows of covers (Reading now, the learner's shelves, To read, Finished) that scroll
 * sideways, or every text in a grid; search, sort, multi-select, and per-cover details, cover
 * and shelf actions.
 */
export function Read() {
  // A phone without its server cannot prepare a text: its texts come from the computer.
  const canAdd = useAddTextOffered();
  const alone = useBrowserAppAlone();
  const services = useServices();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();

  const [view, setView] = useState<View>(() => readPref(VIEW_KEY, ["shelves", "all"], "shelves"));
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
    readPref(SORT_KEY, ["recent", "title", "coverage"], "recent"),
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

  const adding = useTextImports().length > 0;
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
    onSuccess: async () => {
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
  /** A drop on a shelf: added there, and taken off the shelf it came from unless Ctrl was held. */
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
        a.add ? `Added to "${a.shelf.name}"` : `Removed from "${a.shelf.name}"`,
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
  const searching = query.trim() !== "";
  /** The covers of these texts on the page, or only inside `within` (one shelf). */
  const leaving = (ids: string[], within = ".library") =>
    ids.flatMap((id) => [
      ...document.querySelectorAll(`${within} [data-leave-key="${CSS.escape(id)}"]`),
    ]);
  // Covers cascade in on the first visit only, and never after a filter, a sort or a search.
  const first = useFirstVisit("library", [view, shelfPick, sort, query, source].join("\n"));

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

  // A course text and its unit are one object: the text leads to its unit.
  const courseItem = (t: TextListItem): MenuItem[] => {
    const cu = courseUnitOf(t.sourceRef);
    if (!cu) return [];
    return [
      {
        label: "Open its course unit",
        icon: <GraduationCap size={16} aria-hidden />,
        onSelect: () =>
          void navigate({
            to: "/courses/$courseId/$unit",
            params: { courseId: cu.courseId, unit: cu.unit },
          }),
      },
    ];
  };

  const menuFor = (t: TextListItem, row?: ShelfRow): MenuItem[] => [
    { label: "Open", icon: <BookOpen size={16} aria-hidden />, onSelect: () => open(t) },
    {
      label: "Words from this text",
      icon: <ListChecks size={16} aria-hidden />,
      onSelect: () => void navigate({ to: "/read/$textId/words", params: { textId: t.id } }),
    },
    ...courseItem(t),
    {
      label: "Edit details…",
      icon: <Pencil size={16} aria-hidden />,
      onSelect: () => setDetails(t),
    },
    {
      label: "Change cover…",
      icon: <ImageIcon size={16} aria-hidden />,
      onSelect: () => setCoverFor(t),
    },
    {
      label: "Move to…",
      icon: <FolderPlus size={16} aria-hidden />,
      onSelect: () => setShelving({ ids: [t.id], label: t.title }),
    },
    ...(row?.own
      ? [
          {
            label: `Remove from "${row.name}"`,
            icon: <MinusCircle size={16} aria-hidden />,
            onSelect: () =>
              void leaveThen(leaving([t.id], `[data-shelf-id="${CSS.escape(row.id)}"]`), () =>
                shelve.mutateAsync({ shelf: row, ids: [t.id], add: false }),
              ).catch(() => {}),
          },
        ]
      : []),
    {
      label: "Delete…",
      icon: <Trash2 size={16} aria-hidden />,
      danger: true,
      onSelect: () => setPendingDelete(t),
    },
  ];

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
      menu={menuFor(t, row)}
      onToggle={() => toggleSelected(t.id)}
      selecting={selecting}
      selected={selected.has(t.id)}
      dragIds={() => (selected.has(t.id) ? [...selected] : [t.id])}
      fromShelf={row?.own ? row.id : undefined}
      onLongPress={selecting ? undefined : () => setShelving({ ids: [t.id], label: t.title })}
      {...extra}
    />
  );

  const grid = (list: TextListItem[]) => (
    <ul className="shelf lib-grid" aria-label="All texts" data-first={first ? "" : undefined}>
      {list.map((t) => item(t, "grid"))}
    </ul>
  );

  // In the All texts grid the tools stay open: the switch back to the shelves is there.
  const toolsShown = toolsOpen || selecting || searching || view === "all";
  let body: ReactNode;
  if (texts.isPending) {
    body = (
      <div className="shelf" aria-busy>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} style={{ aspectRatio: "4 / 5", borderRadius: 12 }} />
        ))}
      </div>
    );
  } else if (texts.isError) {
    body = (
      <ErrorNotice
        title="Your texts could not be loaded."
        error={texts.error}
        onRetry={() => void texts.refetch()}
      />
    );
  } else if (texts.data.length === 0) {
    // A text being added stands in AddingShelf above.
    body = adding ? null : (
      <EmptyState
        icon={<LibraryIcon size={20} />}
        title="No texts of your own yet"
        description={
          canAdd
            ? "Start with a story above, or paste an article, add a web page, a PDF or a photo."
            : alone
              ? "Start with a story above."
              : "Start with a story above. Your own texts come from your computer, so add them there and they come to the phone when you sync. If you have your own server, you can add them on the phone too."
        }
        action={
          canAdd ? (
            <Link to="/import" className="k-btn k-btn--secondary">
              <Plus size={16} aria-hidden /> Add text
            </Link>
          ) : alone ? undefined : (
            <Link to="/settings" search={{ section: "devices" }} className="k-btn k-btn--secondary">
              Connect a server
            </Link>
          )
        }
      />
    );
  } else if (searching) {
    body = (
      <>
        <p className="lib-count" role="status">
          {found.length === 0
            ? "No texts match."
            : `${plural(found.length, "text matches", "texts match")}`}
        </p>
        {found.length ? grid(found) : null}
      </>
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
    // The picker on top: all shelves, or just one, so Read does not scroll so far.
    const picked = rows.some((r) => r.id === shelfPick) ? shelfPick : "all";
    // The shelf row: always there, + New shelf last. A chip shows only its shelf. The built-in
    // stories have their own section above, not a chip.
    const picker = (
      <nav className="lib-picker" aria-label="Shelves">
        <ShelfChip label="All shelves" active={picked === "all"} onPick={() => pickShelf("all")} />
        {rows.map((row) => {
          const shelf = ownShelves.find((s) => s.id === row.id);
          return (
            <ShelfChip
              key={row.id}
              label={row.name}
              count={row.texts.length}
              active={picked === row.id}
              onPick={() => pickShelf(row.id)}
              onDropTexts={shelf ? (ids, how) => moveTo.mutate({ shelf, ids, how }) : undefined}
            />
          );
        })}
        <NewShelfChip
          onPick={() => setNaming({ open: true })}
          onDropTexts={(ids, how) =>
            void droppedIds(ids, how).then(
              (textIds) => setNaming({ open: true, textIds }),
              (e: unknown) => toast("Could not add the story", errorText(e)),
            )
          }
        />
        <button
          type="button"
          className="lib-chip lib-chip-search"
          aria-label="Search, sort and select"
          aria-expanded={toolsShown}
          aria-controls="lib-tools"
          onClick={() => setToolsOpen((o) => !o)}
        >
          <Search size={15} aria-hidden />
        </button>
      </nav>
    );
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
              ? [
                  {
                    label: "Rename…",
                    icon: <Pencil size={16} aria-hidden />,
                    onSelect: () => setNaming({ open: true, shelf }),
                  },
                  {
                    label: "Delete shelf…",
                    icon: <Trash2 size={16} aria-hidden />,
                    danger: true,
                    onSelect: () => setShelfToDelete(shelf),
                  },
                ]
              : null
          }
          onDropTexts={shelf ? (ids, how) => moveTo.mutate({ shelf, ids, how }) : undefined}
        />
      );
    });
    body = [picker, ...shelfViews];
  }

  return (
    <div className="page library" data-selecting={selecting ? "" : undefined}>
      <PageHeader
        title="Read"
        actions={
          canAdd ? (
            <Link to="/import" className="k-btn k-btn--secondary">
              <Plus size={16} aria-hidden /> Add text
            </Link>
          ) : undefined
        }
      />

      <TodayStrip />
      <NewerSynced as="note" />
      <UpdateCard />
      <SupportCard />

      {needsAnki ? (
        <div className="banner" role="note">
          <span>Connect Anki so Vuurtoren can adapt the text translations to your level.</span>
          <Button
            variant="secondary"
            onClick={() => void navigate({ to: "/settings", search: { section: "words" } })}
          >
            Connect Anki
          </Button>
        </div>
      ) : null}

      {/* The story of the day and the news in easy Dutch (Dutch only, unless switched off). */}
      <TodaySection />
      {/* The built-in stories, right under Today: one entry for them. */}
      <StoriesShelf />

      <section className="lib-own" aria-labelledby="lib-own-h">
        <h2 id="lib-own-h" className="lib-stories-title lib-own-title">
          Your texts
        </h2>
        {alone ? <p className="k-hint">{ADD_TEXTS_ELSEWHERE}</p> : null}
        {/* Texts still being prepared, or that failed, until they are ready or removed. */}
        <AddingShelf />
        {/* Search, sort and Select open from ⌕ at the end of the shelf row. */}
        {texts.data && texts.data.length > 0 && toolsShown ? (
          <div className="lib-tools" id="lib-tools">
            <div className="lib-toolbar" role="group" aria-label="View of your texts">
              <div className="lib-seg" role="radiogroup" aria-label="View">
                {(["shelves", "all"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={view === v}
                    className="lib-seg-btn"
                    onClick={() => {
                      setView(v);
                      writePref(VIEW_KEY, v);
                    }}
                  >
                    {v === "shelves" ? "Shelves" : "All texts"}
                  </button>
                ))}
              </div>
              <div className="lib-toolbar-fields">
                <div className="lib-search">
                  <Input
                    label="Search"
                    type="search"
                    value={query}
                    placeholder="Title, author, note"
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <div className="lib-sort">
                  <Select
                    label="Sort"
                    value={sort}
                    onValueChange={(v) => {
                      setSort(v as SortKey);
                      writePref(SORT_KEY, v);
                    }}
                    options={(Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({
                      value: k,
                      label: SORT_LABEL[k],
                    }))}
                  />
                </div>
                {view === "all" ? (
                  <div className="lib-sort">
                    <Select
                      label="Source"
                      value={source}
                      onValueChange={(v) => setSource(v as SourceId)}
                      options={SOURCES.map((s) => ({ value: s.id, label: s.name }))}
                    />
                  </div>
                ) : null}
                <div className="lib-toolbar-buttons">
                  {/* On the shelves, + New shelf is in the shelf row. */}
                  {view === "all" ? (
                    <Button
                      variant="ghost"
                      aria-label="New shelf"
                      onClick={() => setNaming({ open: true })}
                    >
                      <FolderPlus size={16} aria-hidden />{" "}
                      <span className="lib-wide">New shelf</span>
                    </Button>
                  ) : null}
                  <button
                    type="button"
                    className="k-toggle"
                    aria-pressed={selecting}
                    onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
                  >
                    <SquareCheck size={14} aria-hidden /> Select
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {body}
      </section>

      {selecting ? (
        <div
          className="lib-bulk"
          role="region"
          aria-label="Selection"
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key === "Escape") stopSelecting();
          }}
        >
          <span className="lib-bulk-count" role="status">
            {selected.size === 0
              ? "Tap covers to select them"
              : `${plural(selected.size, "text", "texts")} selected`}
          </span>
          <Button
            variant="primary"
            size="sm"
            disabled={selected.size === 0}
            onClick={() =>
              setShelving({ ids: [...selected], label: plural(selected.size, "text", "texts") })
            }
          >
            <FolderPlus size={16} aria-hidden /> Move to
          </Button>
          <Button variant="ghost" size="sm" onClick={stopSelecting}>
            Done
          </Button>
        </div>
      ) : null}

      <TextDetailsDialog text={details} onClose={() => setDetails(null)} />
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

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
        alert
        title="Delete this text"
        description={
          pendingDelete ? `"${pendingDelete.title}" will be removed from Your texts.` : ""
        }
      >
        <div className="k-dialog-actions">
          <Button variant="ghost" data-dialog-cancel="" onClick={() => setPendingDelete(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              // The cover fades and the rest close up; onError says when the delete fails.
              if (pendingDelete) {
                const id = pendingDelete.id;
                void leaveThen(leaving([id]), () => remove.mutateAsync(id)).catch(() => {});
              }
              setPendingDelete(null);
            }}
          >
            Delete
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={shelfToDelete !== null}
        onOpenChange={(o) => {
          if (!o) setShelfToDelete(null);
        }}
        alert
        title="Delete this shelf"
        description={
          shelfToDelete
            ? `"${shelfToDelete.name}" will be removed. Its texts stay in Your texts.`
            : ""
        }
      >
        <div className="k-dialog-actions">
          <Button variant="ghost" data-dialog-cancel="" onClick={() => setShelfToDelete(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              if (shelfToDelete) dropShelf.mutate(shelfToDelete.id);
              setShelfToDelete(null);
            }}
          >
            Delete shelf
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

interface RovingProps {
  tabIndex: number;
  onFocus: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}

/**
 * One bookshelf row: a header (name, count, the shelf's menu) and covers that scroll sideways
 * with snap. Arrow keys move between covers (one tab stop per row). A learner shelf accepts
 * dropped covers.
 */
function ShelfRowView({
  row,
  first,
  renderItem,
  shelfMenu,
  onDropTexts,
}: {
  row: ShelfRow;
  /** The first visit of this app run: the covers cascade in. */
  first: boolean;
  renderItem: (t: TextListItem, extra: RovingProps) => ReactNode;
  shelfMenu: MenuItem[] | null;
  onDropTexts?: ((ids: string[], how: DropHow) => void) | undefined;
}) {
  const [active, setActive] = useState(0);
  const [over, setOver] = useState(false);
  const headingId = `shelf-${row.id.replace(/[^\w-]/g, "-")}`;
  const current = Math.min(active, Math.max(0, row.texts.length - 1));

  const focusAt = (from: HTMLElement, i: number) => {
    const covers = from.closest(".lib-row")?.querySelectorAll<HTMLElement>(".lib-open");
    if (!covers?.length) return;
    const j = Math.max(0, Math.min(covers.length - 1, i));
    setActive(j);
    covers[j]?.focus();
    covers[j]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };
  const keyFor = (i: number) => (e: KeyboardEvent<HTMLElement>) => {
    const moves: Record<string, number> = {
      ArrowRight: i + 1,
      ArrowLeft: i - 1,
      Home: 0,
      End: row.texts.length - 1,
    };
    const to = moves[e.key];
    if (to === undefined) return;
    e.preventDefault();
    focusAt(e.currentTarget, to);
  };

  const dropProps = onDropTexts ? shelfDrop(onDropTexts, setOver) : {};

  return (
    <>
      <section
        className="lib-shelf"
        aria-labelledby={headingId}
        data-shelf-id={row.id}
        data-own={row.own ? "" : undefined}
        data-drop={over ? "" : undefined}
        data-takes-drop={onDropTexts ? "" : undefined}
        {...dropProps}
      >
        <header className="lib-shelf-head">
          <h3 className="lib-shelf-title" id={headingId}>
            {row.name}
          </h3>
          <span className="lib-shelf-count">{plural(row.texts.length, "text", "texts")}</span>
          {over ? (
            <span className="lib-drop-hint" role="status">
              Drop to move it here
            </span>
          ) : null}
          {shelfMenu ? (
            <MenuButton className="lib-shelf-menu" label={`Shelf ${row.name}`} items={shelfMenu} />
          ) : null}
        </header>
        {row.texts.length ? (
          <ul className="lib-row" aria-labelledby={headingId} data-first={first ? "" : undefined}>
            {row.texts.map((t, i) =>
              renderItem(t, {
                tabIndex: i === current ? 0 : -1,
                onFocus: () => setActive(i),
                onKeyDown: keyFor(i),
              }),
            )}
          </ul>
        ) : (
          <p className="lib-shelf-empty">Nothing here yet. Drag covers here.</p>
        )}
      </section>
    </>
  );
}

/** One shelf in the picker: shows only that shelf; a cover dropped on it goes there. */
/** + New shelf at the end of the row; a cover dropped on it gets a new shelf of its own. */
function NewShelfChip({
  onPick,
  onDropTexts,
}: {
  onPick: () => void;
  onDropTexts: (ids: string[], how: DropHow) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      className="lib-chip lib-chip-new"
      data-drop={over ? "" : undefined}
      onClick={onPick}
      {...shelfDrop(onDropTexts, setOver)}
    >
      + New shelf
    </button>
  );
}

function ShelfChip({
  label,
  count,
  active,
  onPick,
  onDropTexts,
}: {
  label: string;
  count?: number;
  active: boolean;
  onPick: () => void;
  onDropTexts?: ((ids: string[], how: DropHow) => void) | undefined;
}) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      className="lib-chip"
      aria-pressed={active}
      data-drop={over ? "" : undefined}
      onClick={onPick}
      {...(onDropTexts ? shelfDrop(onDropTexts, setOver) : {})}
    >
      {label}
      {count !== undefined ? <span className="lib-chip-count">{count}</span> : null}
    </button>
  );
}
