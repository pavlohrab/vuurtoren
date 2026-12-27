/**
 * The text you are reading, under the lesson card: its cover, how much is left, its first unread
 * line and the way on. Without an open text the next story stands in the same place.
 */
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { Button, NoticeLine, SectionHead } from "@app/ui";
import { NEW_TEXTS } from "../../texts050.js";
import { ContinueCover } from "./ContinueCover.js";
import { Bar } from "./PlateRows.js";
import { type Continue, useContinue } from "./useContinue.js";
import "./continueReading.css";

/**
 * `main`: its button is the page's filled one. `waiting`: its place on the page is not known yet,
 * so it shows as loading.
 */
export function ContinueReading({ main, waiting }: { main: boolean; waiting: boolean }) {
  const next = useContinue("today", waiting);
  // One section all along, so that nothing is made anew as the text comes.
  let body: ReactNode;
  if (next.kind === "waiting") body = <Waiting last={next.last} />;
  else if (next.kind === "book") body = <Open next={next} main={main} />;
  else if (next.kind === "story") body = <Story next={next} main={main} />;
  else if (next.kind === "failed")
    body = (
      <NoticeLine tone="problem" action={{ label: "Try again", onAct: next.retry }}>
        {NEW_TEXTS.storiesFailed}
      </NoticeLine>
    );
  else
    body = (
      <div className="cr-none">
        <p>{NEW_TEXTS.noStory}</p>
        <Link to="/library" className="k-link">
          Library <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
    );
  return (
    <section className="td-reading" aria-labelledby="td-reading-title">
      <SectionHead id="td-reading-title" title={next.title} />
      {body}
    </section>
  );
}

/** The level first and in bold, then the time (204). */
function Meta({ level, time }: { level: string | null | undefined; time: string }) {
  return (
    <p className="cr-meta">
      {level ? (
        <>
          <b>{level}</b> {time}
        </>
      ) : (
        time
      )}
    </p>
  );
}

/** The first unread line, in two lines' room, so nothing moves when it comes. */
function Line({ text }: { text: string | undefined }) {
  return text === undefined ? (
    <div className="cr-q">
      <Bar width="90%" />
    </div>
  ) : (
    <p className="cr-q" lang="nl">
      {text}
    </p>
  );
}

function Open({ next, main }: { next: Extract<Continue, { kind: "book" }>; main: boolean }) {
  const to = { to: "/read/$textId", params: { textId: next.text.id } } as const;
  return (
    <div className="cr">
      <Link {...to} className="cr-cover" tabIndex={-1} aria-hidden>
        <ContinueCover next={next} />
      </Link>
      <div className="cr-text">
        <h3 className="cr-t" lang="nl">
          {next.text.title}
        </h3>
        <Meta level={next.level} time={next.time} />
        <Line text={next.line} />
        <Link {...to} className={main ? "k-btn k-btn--primary cr-go" : "k-link cr-go"}>
          {next.started ? "Continue reading" : "Start reading"}
          {main ? null : <ArrowRight size={14} aria-hidden />}
        </Link>
      </div>
    </div>
  );
}

function Story({ next, main }: { next: Extract<Continue, { kind: "story" }>; main: boolean }) {
  const act = { disabled: next.opening, onClick: next.open };
  return (
    <div className="cr">
      <span className="cr-cover" aria-hidden>
        <ContinueCover next={next} />
      </span>
      <div className="cr-text">
        <h3 className="cr-t" lang="nl">
          {next.story.title}
        </h3>
        <Meta level={next.level} time={next.time} />
        <Line text={next.line} />
        {main ? (
          <Button variant="primary" className="cr-go" {...act}>
            Start reading
          </Button>
        ) : (
          <button type="button" className="k-link cr-go" {...act}>
            Start reading <ArrowRight size={14} aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

/** The card while its text loads: the card's own lines, so nothing under it moves when it comes. */
function Waiting({ last }: { last: string | null }) {
  return (
    <div className="cr" aria-hidden data-waiting="">
      <span className="cr-cover k-skeleton" />
      <div className="cr-text">
        <div className="cr-t">
          {last ? (
            <span className="k-skeleton" lang="nl">
              {last}
            </span>
          ) : (
            <Bar width="70%" />
          )}
        </div>
        <div className="cr-meta">
          <Bar width="8rem" />
        </div>
        <Line text={undefined} />
        <div className="cr-go">
          <Bar width="6rem" />
        </div>
      </div>
    </div>
  );
}
