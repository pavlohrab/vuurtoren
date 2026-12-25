import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Skeleton, Tabs, useToast } from "@app/ui";
import { Covers } from "./Covers.js";
import { storyLine } from "./coverLine.js";
import { STORY_TYPE } from "./LibraryItem.js";
import { StoryCover, useFinishedText } from "./LibraryTextCover.js";
import { useBand } from "./useBand.js";
import { readingState } from "./shelving.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import {
  firstStoryFor,
  readStartLevel,
  STORY_LEVELS,
  storyRows,
  useStartLevelChanges,
} from "../../services/stories.js";
import type { TextListItem } from "../../services/types.js";
import { minutesLeft, readingWpm } from "../../textPages.js";
import { minutesFor } from "../reader/bookMath.js";
import { pageBefore } from "../../shell/viewTransition.js";
import "./storiesShelf.css";

/** The bundled stories with the learner's coverage (shared by the shelf and Today). */
export function useStoryShelf() {
  const services = useServices();
  useStartLevelChanges();
  return useQuery({ queryKey: ["stories"], queryFn: () => services.storyShelf() });
}

/** Open a bundled story: it joins Your texts (once) and the reader opens it. */
export function useOpenStory() {
  const services = useServices();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (slug: string) => services.openStory(slug),
    onSuccess: async (textId) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["texts"] }),
        qc.invalidateQueries({ queryKey: ["stories"] }),
      ]);
      void navigate({ to: "/read/$textId", params: { textId } });
    },
    onError: (e) => toast("Could not open the story", errorText(e)),
  });
}

/** The level and the place in the row as Library was left, for the way back from a text. */
const left: { level: string | null; scroll: number } = { level: null, scroll: 0 };

/** The text the learner comes back from, or null when Library was opened from another page. */
function textBefore(): string | null {
  const id = /^\/read\/([^/]+)/.exec(pageBefore() ?? "")?.[1];
  return id ? decodeURIComponent(id) : null;
}

/**
 * Stories for you: the graded stories that come with Vuurtoren as drawn covers, one level at a
 * time. The learner's level is chosen when Library opens. Back from a text the shelf stands where
 * it was, with the story that was read in sight.
 */
export function StoriesShelf({
  first = false,
  moves = true,
}: {
  /** The first visit of this app run: the covers of the learner's level cascade in. */
  first?: boolean;
  moves?: boolean;
}) {
  const services = useServices();
  const shelf = useStoryShelf();
  const rows = storyRows(shelf.data ?? [], readStartLevel());
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  const open = useOpenStory();
  // The first of two fast taps: the second one comes before the page is drawn again.
  const opening = useRef(false);
  const openOnce = (slug: string) => {
    if (opening.current) return;
    opening.current = true;
    open.mutate(slug, { onSettled: () => (opening.current = false) });
  };

  const [back] = useState(() => {
    const text = textBefore();
    return text === null ? null : { text, ...left };
  });
  const [picked, setPicked] = useState<string | null>(null);
  const read = back && shelf.data?.find((c) => c.textId === back.text);
  const wanted = picked ?? read?.level ?? back?.level;
  const mine = rows[0];
  const row = rows.find((r) => r.level === wanted) ?? mine;
  const level = row?.level;
  // Only a choice is kept: without one the shelf follows the learner's level.
  const kept = picked ?? back?.level ?? null;
  useEffect(() => {
    left.level = kept;
  }, [kept]);

  const section = useRef<HTMLElement>(null);
  const [backScroll] = useState(() => back?.scroll ?? 0);
  const readSlug = read?.slug;
  useLayoutEffect(() => {
    const list = section.current?.querySelector<HTMLElement>(".lib-row");
    if (!list || !level) return;
    const atBack = back !== null && picked === null;
    if (atBack) {
      list.scrollLeft = backScroll;
      const cover = readSlug && list.querySelector(`[data-story="${CSS.escape(readSlug)}"]`);
      if (cover) showWhole(list, cover);
    }
    left.scroll = list.scrollLeft;
    const note = () => void (left.scroll = list.scrollLeft);
    list.addEventListener("scroll", note, { passive: true });
    return () => list.removeEventListener("scroll", note);
  }, [level, picked, back, backScroll, readSlug]);

  if (shelf.isError) return null;
  // For a new learner at A1 the story to start with stands first, and says so until one is opened.
  const start = level === "A1" ? firstStoryFor("A1", row!.covers) : null;
  // The level with the most stories. A shorter one keeps its height on a computer, so nothing
  // below moves when another is chosen.
  const most = Math.max(0, ...rows.map((r) => r.covers.length));
  const covers = start
    ? [...row!.covers].sort((a, b) => Number(b.slug === start) - Number(a.slug === start))
    : (row?.covers ?? []);
  const isNew = mine?.level === "A1" && shelf.data?.every((c) => c.textId === null);
  return (
    <section ref={section} className="lib-stories" aria-labelledby="lib-stories-title">
      <header className="stories-head">
        <h2 className="k-section-title" id="lib-stories-title">
          Stories for you
        </h2>
        {level ? (
          <Tabs
            aria-label="Level"
            items={STORY_LEVELS.filter((l) => rows.some((r) => r.level === l)).map((l) => ({
              value: l,
              label: l,
            }))}
            value={level}
            onValueChange={setPicked}
          />
        ) : shelf.isPending ? (
          <span className="stories-levels-room" />
        ) : null}
      </header>
      {shelf.isPending ? (
        // The room of the covers and of their lines, so nothing below moves.
        <ul className="lib-row" aria-busy>
          {[0, 1, 2].map((i) => (
            <li key={i} className="lib-item" data-variant="shelf">
              <Skeleton className="stories-skeleton" style={{ height: "auto" }} />
              <div className="lib-item-meta">
                <span>&nbsp;</span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {level ? (
        <div className="stories-stack">
          <section key={level} aria-label={level}>
            <Covers first={first && picked === null}>
              {covers.map((c) => (
                <Story
                  key={c.slug}
                  story={c}
                  text={texts.data?.find((t) => t.id === c.textId)}
                  startHere={isNew === true && c.slug === start}
                  pending={open.isPending}
                  onOpen={() => openOnce(c.slug)}
                  moves={moves}
                />
              ))}
            </Covers>
          </section>
          {covers.length < most ? (
            // Not seen: as many empty covers as that level has, laid out under this one.
            <ul className="stories-room" aria-hidden>
              {Array.from({ length: most }, (_, i) => (
                <li key={i} className="lib-item">
                  <div className="stories-skeleton" />
                  <div className="lib-item-meta">
                    <span>&nbsp;</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

type Row = ReturnType<typeof storyRows>[number];

/** Scrolls the row, and never the page, so that the whole cover is in it. */
function showWhole(row: HTMLElement, cover: Element) {
  const r = row.getBoundingClientRect();
  const c = cover.getBoundingClientRect();
  const edge = parseFloat(getComputedStyle(row).paddingInlineStart) || 0;
  if (c.left < r.left + edge) row.scrollLeft += c.left - r.left - edge;
  else if (c.right > r.right - edge) row.scrollLeft += c.right - r.right + edge;
}

/** One story: its drawn cover, and one line under it. */
function Story({
  story: c,
  text,
  startHere,
  pending,
  onOpen,
  moves,
}: {
  story: Row["covers"][number];
  /** Its text in Your texts, once opened. */
  text: TextListItem | undefined;
  /** The first story of a new learner. */
  startHere: boolean;
  pending: boolean;
  onOpen: () => void;
  moves: boolean;
}) {
  const read = useFinishedText(c.textId ?? "", c.textId !== null);
  const state = text ? readingState(text) : null;
  // A text read to its end before the app kept what was seen has no time of its finish.
  const finished = read !== undefined || (state?.kind === "done" && text?.finishedAt === undefined);
  const item = useRef<HTMLLIElement>(null);
  const band = useBand(item, c.textId ?? "", read?.at, moves);
  const reading = state?.kind === "reading" ? state : null;
  const wpm = readingWpm();
  return (
    <li
      ref={item}
      className="lib-item"
      data-variant="shelf"
      data-story={c.slug}
      data-rm-fade=""
      data-band-waits={band === "waits" ? "" : undefined}
    >
      {/* A story dragged onto one of your shelves joins your texts there. The drag sits on this
          box: Chromium starts no drag from a button. */}
      <div
        className="lib-item-cover"
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(STORY_TYPE, c.slug);
          e.dataTransfer.setData("text/plain", c.title);
          e.dataTransfer.effectAllowed = "move";
          e.currentTarget.closest(".library")?.setAttribute("data-dragging", "");
        }}
      >
        <button
          type="button"
          className="lib-open"
          aria-label={c.textId ? `${c.title}, In your texts` : c.title}
          title={c.summary}
          disabled={pending}
          onClick={onOpen}
        >
          <StoryCover
            slug={c.slug}
            textId={c.textId}
            title={c.title}
            kind="story"
            look="mounted"
            progress={reading ? reading.page / reading.pages : null}
            finished={finished}
            band={band === "unroll" ? "unroll" : "still"}
          />
        </button>
      </div>
      <div className="lib-item-meta">
        <span>
          {startHere ? (
            <b>Start here</b>
          ) : (
            storyLine({
              finished,
              left: reading && text ? minutesLeft(text, wpm) : null,
              opened: c.textId !== null,
              minutes: minutesFor(c.words, wpm),
            })
          )}
        </span>
      </div>
    </li>
  );
}
