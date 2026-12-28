/**
 * What you can also do today: the slips of words and grammar, and a row to the part you used
 * last.
 */
import { grammarTopic } from "@app/content";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { RowLink, SectionHead, Slip } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { LastPart, Slips } from "../../services/todayTypes.js";
import type { TodayView } from "../../services/types.js";
import { awayLine } from "../../todayText.js";
import { noVoiceNow, useDutchVoice } from "../../practice/speech.js";
import { answersSaved } from "../answerSaves.js";
import { learnNewWords } from "../learnNewWords.js";
import "./optional.css";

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
 * last stands under Continue reading, and the words you met are in Words (269).
 */
export function Optional({
  view,
  known,
  anki = false,
  desk = false,
}: {
  view: TodayView | null;
  known: boolean;
  /** With words in Anki the words you met are a lesson: there are no flashcards here (197). */
  anki?: boolean;
  desk?: boolean;
}) {
  const services = useServices();
  const voice = useDutchVoice();
  const slips = useQuery({
    queryKey: ["slips", "today", voice],
    queryFn: () =>
      answersSaved().then(() => services.slips("today", { noVoice: noVoiceNow(), asCards: true })),
    enabled: known && voice !== undefined,
    refetchOnMount: "always",
  });
  const last = useLastPart();
  // The slips and the row come together.
  if (slips.isPending || last.isPending) return null;
  // A finished day has the button on its card, and a day back starts with few new words.
  const over = view !== null && !view.counting && !view.next;
  // New words come after the day's flashcards and after due words that did not fit (244).
  const notYet =
    view !== null &&
    (view.plan.spread > 0 || view.parts.some((p) => p.kind === "cards" && p.done < p.total));
  const chips = slipsOf(
    desk && slips.data ? { ...slips.data, met: null } : slips.data,
    over || notYet || (view !== null && awayLine(view) !== null),
    anki,
  );
  const row = desk ? null : last.data;
  if (!chips.length && !row) return null;
  return (
    <section className="opt" aria-labelledby="opt-title">
      <SectionHead id="opt-title" title="Optional" />
      {chips.length ? <div className="k-slips">{chips}</div> : null}
      {row ? <LastRow part={row} /> : null}
    </section>
  );
}

function slipsOf(slips: Slips | undefined, noMore: boolean, anki: boolean) {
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
        link={
          anki ? practice(met.keys) : <Link to="/review" search={{ more: "met", from: "today" }} />
        }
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
        title="Learn new words"
        big={String(more.keys.length)}
        words={more.words}
        link={<Link {...learnNewWords("today")} />}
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
