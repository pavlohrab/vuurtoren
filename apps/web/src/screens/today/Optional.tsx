/**
 * What you can also do today: up to three texts you can read, the slips of words and grammar, and
 * a row to the part you used last.
 */
import { grammarTopic } from "@app/content";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef } from "react";
import { RowLink, SectionHead, Skeleton, Slip } from "@app/ui";
import { dayMonth } from "../../format.js";
import { useServices } from "../../services/context.js";
import { newsTextId } from "../../services/news.js";
import type { LastPart, ShelfEntry, Slips } from "../../services/todayTypes.js";
import type { TodayView } from "../../services/types.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { awayLine } from "../../todayText.js";
import { noVoiceNow, useDutchVoice } from "../../practice/speech.js";
import { StoryCover } from "../library/LibraryTextCover.js";
import { answersSaved } from "../answerSaves.js";
import { useReaderPrefs } from "../reader/readerPrefs.js";
import { useLocalDay, useOpenDaily } from "./useOpenDaily.js";
import "./continueReading.css";
import "./optional.css";

/** Set when the last shelf had no cover: then no room is kept for one. */
const NO_SHELF_KEY = "vuurtoren.today.noShelf";

const useLastPart = () => {
  const services = useServices();
  return useQuery({
    queryKey: ["lastPart"],
    queryFn: () => services.lastPart(),
    refetchOnMount: "always",
  });
};

/** The part used last, under Continue reading on a computer. */
export function LastUsed() {
  const { data } = useLastPart();
  return data ? <LastRow part={data} /> : null;
}

/**
 * `known`: the day has been read, also as one without a list. `desk`: on a computer the part used
 * last stands under Continue reading, and the words you met are in Practice and Words (269).
 */
export function Optional({
  view,
  known,
  desk = false,
}: {
  view: TodayView | null;
  known: boolean;
  desk?: boolean;
}) {
  const services = useServices();
  const [{ daily }] = useReaderPrefs();
  const voice = useDutchVoice();
  const shelf = useQuery({
    // Under "news": opening a text reads it again, and so does the Daily switch.
    queryKey: ["news", daily, "today"],
    queryFn: () => services.todayShelf(),
    enabled: daily,
    refetchOnMount: "always",
  });
  const slips = useQuery({
    queryKey: ["slips", "today", voice],
    queryFn: () => answersSaved().then(() => services.slips("today", { noVoice: noVoiceNow() })),
    enabled: known && voice !== undefined,
    refetchOnMount: "always",
  });
  const last = useLastPart();
  const none = shelf.isError || shelf.data?.length === 0;
  useEffect(() => {
    if (none || shelf.data) writeLocal(NO_SHELF_KEY, none ? "1" : null);
  }, [none, shelf.data]);

  // The slips and the row come together. A story that is slower gets its room kept.
  if (slips.isPending || last.isPending) return null;
  // A finished day has the button on its card, and a day back starts with few new words.
  const over = view !== null && !view.counting && !view.next;
  const chips = slipsOf(
    desk && slips.data ? { ...slips.data, met: null } : slips.data,
    over || (view !== null && awayLine(view) !== null),
  );
  const row = desk ? null : last.data;
  const covers = daily ? (shelf.data ?? []) : [];
  if (!chips.length && !row && !covers.length) return null;
  const keep = daily && shelf.isPending && readLocal(NO_SHELF_KEY) === null;
  return (
    <section className="opt" aria-labelledby="opt-title">
      <SectionHead id="opt-title" title="Optional" />
      {covers.length ? (
        <Shelf entries={covers} />
      ) : keep ? (
        <div className="opt-shelf" aria-hidden>
          {[0, 1, 2].map((n) => (
            <div key={n} className="opt-book">
              <span className="opt-cover k-skeleton" />
              <Skeleton style={{ width: "70%" }} />
              <span className="opt-meta">
                <Skeleton style={{ width: "100%" }} />
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {chips.length ? <div className="k-slips">{chips}</div> : null}
      {row ? <LastRow part={row} /> : null}
    </section>
  );
}

function slipsOf(slips: Slips | undefined, noMore: boolean) {
  if (!slips) return [];
  const { met, mistakes, more, topics } = slips;
  const practice = (keys: string[]) => (
    <Link to="/practice" search={{ words: keys.join(","), start: "1", from: "today" }} />
  );
  const topic = topics[0];
  return [
    met ? (
      <Slip
        key="met"
        title="Words you met while reading"
        big={String(met.keys.length)}
        words={met.words}
        link={practice(met.keys)}
      />
    ) : null,
    mistakes ? (
      <Slip
        key="mistakes"
        title="Your mistakes this week"
        big={String(mistakes.keys.length)}
        words={mistakes.words}
        missed
        link={practice(mistakes.keys)}
      />
    ) : null,
    more && !noMore ? (
      <Slip
        key="more"
        title="More new words"
        big={`+${more.keys.length}`}
        words={more.words}
        link={<Link to="/lesson" search={{ more: "1", from: "today" }} />}
      />
    ) : null,
    topic ? (
      <Slip
        key="topic"
        title={topic.title}
        line={
          topic.percent === null ? "Grammar, not practiced yet" : `Grammar, ${topic.percent}% right`
        }
        {...(topic.percent === null ? {} : { meter: topic.percent })}
        link={<Link to="/grammar/$topic" params={{ topic: topic.id }} />}
      />
    ) : null,
  ].filter((chip) => chip !== null);
}

function Shelf({ entries }: { entries: ShelfEntry[] }) {
  const open = useOpenDaily();
  const today = useLocalDay();
  // The mutation says it is busy a moment late. Only a failure frees the covers again, as a text
  // that opens leaves the page.
  const opening = useRef(false);
  const press = (date: string, slug: string) => {
    if (opening.current) return;
    opening.current = true;
    open.mutate({ date, slug }, { onError: () => void (opening.current = false) });
  };
  return (
    <div className="opt-shelf">
      {entries.map((e) => (
        <Book
          key={e.slug}
          entry={e}
          label={e.kind === "news" ? "News" : e.date === today ? "Today's story" : dayMonth(e.date)}
          pending={open.isPending}
          onOpen={() => press(e.date, e.slug)}
        />
      ))}
    </div>
  );
}

function Book({
  entry: e,
  label,
  pending,
  onOpen,
}: {
  entry: ShelfEntry;
  label: string;
  pending: boolean;
  onOpen: () => void;
}) {
  const id = useId();
  const sources = [...new Set(e.sources)];
  const facts = `${e.words} words, you know ${Math.floor(e.known * 100 + 1e-6)}%`;
  return (
    <button
      type="button"
      className="opt-book"
      aria-labelledby={`${id}k ${id}t ${id}m${e.opened ? ` ${id}o` : ""}`}
      disabled={pending}
      onClick={onOpen}
    >
      <span className="opt-cover" aria-hidden>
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
            <span className="k-cover-title" lang="nl" id={`${id}t`}>
              {e.title}
            </span>
          }
        />
      </span>
      <span className="opt-kind" id={`${id}k`}>
        {label}
      </span>
      <span className="opt-meta" id={`${id}m`}>
        {e.kind === "news" ? (
          `${sources.map((s) => `${s}, `).join("")}${facts}`
        ) : (
          <>
            {e.level ? <b>{e.level}</b> : null} {facts}
          </>
        )}
      </span>
      {e.opened ? (
        <span className="opt-meta" id={`${id}o`}>
          In your texts
        </span>
      ) : null}
    </button>
  );
}

/** One link to the part used last: the exam, Talk or a grammar topic. */
function LastRow({ part }: { part: LastPart }) {
  return (
    <ul className="k-list opt-last">
      <li>
        {part.kind === "talk" ? (
          <RowLink label="Talk" link={<Link to="/talk" />} />
        ) : part.kind === "grammar" ? (
          <RowLink
            label="Grammar"
            line={grammarTopic(part.topic)?.title}
            link={<Link to="/grammar/$topic" params={{ topic: part.topic }} />}
          />
        ) : part.part ? (
          <RowLink
            label="Exam"
            line={<span lang="nl">{part.part}</span>}
            link={<Link to="/exam/$part" params={{ part: part.part.toLowerCase() }} />}
          />
        ) : (
          <RowLink label="Exam" link={<Link to="/exam" />} />
        )}
      </li>
    </ul>
  );
}
