/** Today's story with its cover, then the news of the day as rows. */
import { useQuery } from "@tanstack/react-query";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { ComputerFrameContext, RowLink, SectionHead, Skeleton } from "@app/ui";
import { dayMonth } from "../../format.js";
import { useServices } from "../../services/context.js";
import { newsTextId } from "../../services/news.js";
import type { ShelfEntry } from "../../services/todayTypes.js";
import { readLocalJSON, writeLocalJSON } from "../../storage/local.js";
import { StoryCover } from "../library/LibraryTextCover.js";
import { useReaderPrefs } from "../reader/readerPrefs.js";
import { useLocalDay, useOpenDaily } from "./useOpenDaily.js";
import "./continueReading.css";
import "./dailyPart.css";

/** The shape of the last part, kept for the room while the next one loads. */
const SHAPE_KEY = "vuurtoren.today.noShelf";
/** Stored when the last shelf had nothing: then no room is kept. */
const NONE = 1;
/** The news items that show before "more". */
const NEWS_SHOWN = 3;

interface Shape {
  story: boolean;
  news: number;
  /** The part's height, which holds at this window width only. */
  height?: number | undefined;
  width?: number | undefined;
}

/** `null` when the last shelf had nothing. A missing or broken value gets the usual room. */
function lastShape(): Shape | null {
  const stored = readLocalJSON(SHAPE_KEY);
  if (stored === NONE) return null;
  const { story, news, height, width } = (stored ?? {}) as Partial<Record<keyof Shape, unknown>>;
  if (typeof story !== "boolean" || typeof news !== "number")
    return { story: true, news: NEWS_SHOWN };
  return {
    story,
    news,
    height: Number.isFinite(height) && (height as number) > 0 ? (height as number) : undefined,
    width: width as number | undefined,
  };
}

export function DailyPart() {
  const services = useServices();
  const [{ daily }] = useReaderPrefs();
  const shelf = useQuery({
    // Under "news": opening a text reads it again, and so does the Daily switch.
    queryKey: ["news", daily, "today"],
    queryFn: () => services.todayShelf(),
    enabled: daily,
    refetchOnMount: "always",
  });
  // A failed re-read leaves the last shelf on screen, so its room is kept too.
  const none = shelf.data ? shelf.data.length === 0 : shelf.isError;
  useEffect(() => {
    if (none) writeLocalJSON(SHAPE_KEY, NONE);
  }, [none]);

  if (!daily) return null;
  if (shelf.isPending) {
    const shape = lastShape();
    return shape ? <Waiting shape={shape} /> : null;
  }
  return shelf.data?.length ? <Part entries={shelf.data} /> : null;
}

function Part({ entries }: { entries: ShelfEntry[] }) {
  const desk = useContext(ComputerFrameContext);
  const open = useOpenDaily();
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // The mutation says it is busy a moment late. Only a failure frees the rows again, as a text
  // that opens leaves the page.
  const opening = useRef(false);
  const press = ({ date, slug }: ShelfEntry) => {
    if (opening.current) return;
    opening.current = true;
    open.mutate({ date, slug }, { onError: () => void (opening.current = false) });
  };
  // The button goes away, so the focus goes to the first item it brought.
  useEffect(() => {
    if (all) list.current?.querySelectorAll("button")[NEWS_SHOWN]?.focus();
  }, [all]);
  const story = entries.find((e) => e.kind === "story");
  const news = entries.filter((e) => e.kind === "news");
  const more = all ? 0 : Math.max(0, news.length - NEWS_SHOWN);
  const today = useLocalDay();
  // All entries are of the newest stored day, which may be an earlier one.
  const day = entries[0]!.date === today ? "Today's" : "Latest";
  const title = `${day} ${!story ? "news" : news.length ? "story and news" : "story"}`;

  const section = useRef<HTMLElement>(null);
  const hasStory = story !== undefined;
  useEffect(() => {
    const element = section.current!;
    // The opened list is not what the next visit starts with.
    if (all) return;
    const keep = () => {
      const height = element.offsetHeight;
      const shape: Shape = { story: hasStory, news: news.length };
      writeLocalJSON(SHAPE_KEY, { ...shape, height, width: window.innerWidth });
    };
    keep();
    if (typeof ResizeObserver === "undefined") return;
    const resized = new ResizeObserver(keep);
    resized.observe(element);
    return () => resized.disconnect();
  }, [all, hasStory, news.length, entries]);
  return (
    <section
      ref={section}
      className="dp"
      aria-labelledby="dp-title"
      data-desk={desk || undefined}
      data-story={story ? true : undefined}
    >
      <SectionHead id="dp-title" title={title} />
      <div className="dp-body">
        {story ? (
          <Story
            entry={story}
            old={story.date !== today}
            desk={desk}
            pending={open.isPending}
            onOpen={() => press(story)}
          />
        ) : null}
        {news.length ? (
          <ul className="k-list dp-list" ref={list}>
            {news.slice(0, news.length - more).map((e) => (
              <li key={e.slug}>
                <RowLink
                  label={<span lang="nl">{e.title}</span>}
                  line={
                    <>
                      {[
                        ...(e.date === today ? [] : [dayMonth(e.date)]),
                        ...new Set(e.sources),
                        facts(e),
                      ].join(", ")}
                      {e.opened ? <span className="dp-opened">In your texts</span> : null}
                    </>
                  }
                  go={desk ? "arrow" : "angle"}
                  busy={open.isPending && open.variables.slug === e.slug}
                  disabled={open.isPending}
                  onOpen={() => press(e)}
                />
              </li>
            ))}
          </ul>
        ) : null}
        {more ? (
          <button type="button" className="k-link dp-more" onClick={() => setAll(true)}>
            {more} more news {more === 1 ? "item" : "items"}
          </button>
        ) : null}
      </div>
    </section>
  );
}

const facts = (e: ShelfEntry) => `${e.words} words, you know ${Math.floor(e.known * 100 + 1e-6)}%`;

function Story({
  entry: e,
  old,
  desk,
  pending,
  onOpen,
}: {
  entry: ShelfEntry;
  old: boolean;
  desk: boolean;
  pending: boolean;
  onOpen: () => void;
}) {
  const id = useId();
  return (
    <button
      type="button"
      className="dp-story"
      aria-labelledby={`${id}t ${id}m`}
      aria-disabled={pending || undefined}
      onClick={onOpen}
    >
      <span className="dp-cover" aria-hidden>
        <StoryCover
          slug={null}
          // The news is Dutch only, and so is the id of the text it becomes.
          textId={e.opened ? newsTextId("nl", e.date, e.slug) : null}
          own={e.coverArtwork}
          title={e.title}
          kind="paste"
          showLabel={false}
          size="sm"
          titleSlot={
            <span className="k-cover-title" lang="nl">
              {e.title}
            </span>
          }
        />
      </span>
      <span className="dp-text">
        <span className="dp-title" lang="nl" id={`${id}t`}>
          {e.title}
        </span>
        <span className="dp-meta" id={`${id}m`}>
          {old ? dayMonth(e.date) : "Today's story"}
          {e.level ? (
            <>
              , <b>{e.level}</b>
            </>
          ) : null}
          {desk ? ", " : <br />}
          {facts(e)}
          {e.opened ? <span className="dp-opened">In your texts</span> : null}
        </span>
      </span>
    </button>
  );
}

/** The room of the part while it loads: the last part's form, with bars for its words. */
function Waiting({ shape }: { shape: Shape }) {
  const desk = useContext(ComputerFrameContext);
  const rows = Math.min(shape.news, NEWS_SHOWN);
  const height = shape.width === window.innerWidth && shape.height ? shape.height : undefined;
  return (
    <div
      className="dp"
      aria-hidden
      data-desk={desk || undefined}
      data-story={shape.story || undefined}
      style={{ height }}
    >
      <div className="k-section-head k-section-head--page">
        <h2 className="k-section-title">
          <Line width="12em" />
        </h2>
      </div>
      <div className="dp-body">
        {shape.story ? (
          <div className="dp-story">
            <span className="dp-cover k-skeleton" />
            <span className="dp-text">
              <span className="dp-title">
                <Line width="70%" />
              </span>
              <span className="dp-meta">
                <Line width="90%" />
                {desk ? null : <Line width="60%" />}
              </span>
            </span>
          </div>
        ) : null}
        {rows ? (
          <ul className="k-list dp-list">
            {Array.from({ length: rows }, (_, n) => (
              <li key={n}>
                <div className="k-row">
                  <span className="k-row-main">
                    <span className="k-row-title">
                      <Line width="85%" />
                      {desk ? null : <Line width="40%" />}
                    </span>
                    <span className="k-row-hint">
                      <Line width="55%" />
                    </span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {shape.news > NEWS_SHOWN ? (
          <div className="dp-more">
            <Skeleton style={{ width: "9em" }} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A bar as high as a line of the text around it. */
const Line = ({ width }: { width: string }) => (
  <span className="dp-line">
    <Skeleton style={{ width, height: "0.7lh" }} />
  </span>
);
