/** Today's story with its cover, then the news of the day as rows. */
import { useQuery } from "@tanstack/react-query";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { ComputerFrameContext, RowLink, SectionHead, Skeleton } from "@app/ui";
import { dayMonth } from "../../format.js";
import { useServices } from "../../services/context.js";
import { newsTextId } from "../../services/news.js";
import type { ShelfEntry } from "../../services/todayTypes.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { StoryCover } from "../library/LibraryTextCover.js";
import { useReaderPrefs } from "../reader/readerPrefs.js";
import { useLocalDay, useOpenDaily } from "./useOpenDaily.js";
import "./continueReading.css";
import "./dailyPart.css";

/** Set when the last shelf had nothing: then no room is kept for it. */
const NO_SHELF_KEY = "vuurtoren.today.noShelf";
/** The news items that show before "more". */
const NEWS_SHOWN = 3;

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
  const none = shelf.isError || shelf.data?.length === 0;
  useEffect(() => {
    if (none || shelf.data) writeLocal(NO_SHELF_KEY, none ? "1" : null);
  }, [none, shelf.data]);

  if (!daily) return null;
  if (shelf.isPending) return readLocal(NO_SHELF_KEY) === null ? <Waiting /> : null;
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
  const title = !story ? "Today's news" : news.length ? "Today's story and news" : "Today's story";
  return (
    <section
      className="dp"
      aria-labelledby="dp-title"
      data-desk={desk || undefined}
      data-story={story ? true : undefined}
    >
      <SectionHead id="dp-title" title={title} />
      <div className="dp-body">
        {story ? (
          <Story entry={story} desk={desk} pending={open.isPending} onOpen={() => press(story)} />
        ) : null}
        {news.length ? (
          <ul className="k-list dp-list" ref={list}>
            {news.slice(0, news.length - more).map((e) => (
              <li key={e.slug}>
                <RowLink
                  label={<span lang="nl">{e.title}</span>}
                  line={
                    <>
                      {[...new Set(e.sources), facts(e)].join(", ")}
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
  desk,
  pending,
  onOpen,
}: {
  entry: ShelfEntry;
  desk: boolean;
  pending: boolean;
  onOpen: () => void;
}) {
  const id = useId();
  const today = useLocalDay();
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
          {e.date === today ? "Today's story" : dayMonth(e.date)}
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

/** The room of the part while it loads. */
function Waiting() {
  return (
    <div className="dp" aria-hidden>
      <div className="k-section-head k-section-head--page">
        <span className="k-section-title">
          <Skeleton style={{ width: "12em" }} />
        </span>
      </div>
      <div className="dp-story">
        <span className="dp-cover k-skeleton" />
        <span className="dp-text">
          <Skeleton style={{ width: "70%" }} />
          <Skeleton style={{ width: "90%" }} />
        </span>
      </div>
      <ul className="k-list dp-list">
        {Array.from({ length: NEWS_SHOWN }, (_, n) => (
          <li key={n}>
            <div className="k-row dp-wait">
              <span className="k-row-main">
                <Skeleton style={{ width: "85%" }} />
                <Skeleton style={{ width: "55%" }} />
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
