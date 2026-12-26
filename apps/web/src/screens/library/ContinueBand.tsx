/** Library on a computer: the text to continue, or the next story, in the teal band (0.5.1). */
import { Link } from "@tanstack/react-router";
import { Button } from "@app/ui";
import { NEW_TEXTS } from "../../texts050.js";
import { ContinueCover } from "../today/ContinueCover.js";
import { Bar } from "../today/PlateRows.js";
import { type Continue, useContinue } from "../today/useContinue.js";
import "./continueBand.css";

export function ContinueBand() {
  const next = useContinue("library");
  // The band is as high in every state, so nothing under it moves as the text comes.
  return (
    <section
      className="lib-now"
      aria-label={next.title}
      aria-busy={next.kind === "waiting" || undefined}
    >
      <Content next={next} />
    </section>
  );
}

function Content({ next }: { next: Continue }) {
  if (next.kind === "failed")
    return (
      <div className="lib-now-alone">
        <p role="alert">{NEW_TEXTS.storiesFailed}</p>
        <Button size="lg" className="lib-now-go" onClick={next.retry}>
          Try again
        </Button>
      </div>
    );
  if (next.kind === "none")
    return (
      <div className="lib-now-alone">
        <p>{next.texts ? NEW_TEXTS.noStoryHere : NEW_TEXTS.noStoryAtAll}</p>
      </div>
    );
  if (next.kind === "waiting") return <Waiting last={next.last} />;
  const book = next.kind === "book" ? next : null;
  const to = book && ({ to: "/read/$textId", params: { textId: book.text.id } } as const);
  const cover = <ContinueCover next={next} />;
  return (
    <>
      {to ? (
        <Link {...to} className="cr-cover" tabIndex={-1} aria-hidden>
          {cover}
        </Link>
      ) : (
        <span className="cr-cover" aria-hidden>
          {cover}
        </span>
      )}
      <div className="lib-now-text">
        <h2 className="lib-now-t" lang="nl">
          {next.kind === "book" ? next.text.title : next.story.title}
        </h2>
        <p className="lib-now-q" lang="nl">
          {next.line ?? <Bar width="min(420px, 90%)" />}
        </p>
        <p className="lib-now-m">
          {next.level ? <b>{next.level}</b> : null} {next.time}
        </p>
        {to ? (
          <Link {...to} className="k-btn k-btn--lg lib-now-go">
            {book!.started ? "Continue" : "Start reading"}
          </Link>
        ) : next.kind === "story" ? (
          <Button size="lg" className="lib-now-go" disabled={next.opening} onClick={next.open}>
            Start reading
          </Button>
        ) : null}
      </div>
    </>
  );
}

/** The band's own lines, with the title shown last, which may take two. */
function Waiting({ last }: { last: string | null }) {
  return (
    <>
      <span className="cr-cover k-skeleton" aria-hidden />
      <div className="lib-now-text" aria-hidden>
        <div className="lib-now-t">
          <span className="k-skeleton" lang="nl">
            {last ?? "Een verhaal"}
          </span>
        </div>
        <div className="lib-now-q">
          <Bar width="min(420px, 90%)" />
        </div>
        <div className="lib-now-m">
          <Bar width="120px" />
        </div>
        <span className="lib-now-go k-skeleton" />
      </div>
    </>
  );
}
