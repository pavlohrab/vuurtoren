/** Reading: the text finished last and the text opened last, as covers. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type CSSProperties, useId } from "react";
import { SectionHead, Skeleton } from "@app/ui";
import { readLastText, readLastTextAt } from "../../lastText.js";
import { useServices } from "../../services/context.js";
import type { TextListItem } from "../../services/types.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { minutesLeft, pickOpened, readingState, readingWpm, readShare } from "../../textPages.js";
import { LibraryTextCover } from "../library/LibraryTextCover.js";
import "./sections.css";

const at = (t: TextListItem) => t.finishedAt ?? t.readAt ?? 0;

export function ReadingShelf() {
  const services = useServices();
  const id = useId();
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  if (texts.isError && !texts.data)
    return (
      <section className="ps" data-look="0.5" aria-labelledby={id}>
        <SectionHead id={id} title="Reading" />
        <ErrorNotice
          title="Your texts could not be loaded."
          error={texts.error}
          onRetry={() => void texts.refetch()}
        />
      </section>
    );
  if (!texts.data)
    return (
      <div className="ps ps-wait ps-wait--shelf" aria-hidden="true">
        <Skeleton style={{ height: "100%" }} />
      </div>
    );
  const finished = texts.data
    .filter((t) => readingState(t).kind === "done")
    .sort((a, b) => at(b) - at(a))[0];
  // Never a finished one, so no text stands here twice.
  const opened = pickOpened(texts.data, readLastText(), readLastTextAt())?.text;
  if (!finished && !opened) return null;
  return (
    <section className="ps" data-look="0.5" aria-labelledby={id}>
      <SectionHead id={id} title="Reading" />
      <div className="ps-shelf">
        {finished ? <Book text={finished} done /> : null}
        {opened ? <Book text={opened} /> : null}
      </div>
    </section>
  );
}

function Book({ text, done }: { text: TextListItem; done?: boolean }) {
  const left = done ? 0 : minutesLeft(text, readingWpm());
  return (
    <Link to="/read/$textId" params={{ textId: text.id }} className="ps-book">
      <span className="ps-cover">
        <LibraryTextCover text={{ ...text, coverage: null }} showLabel={false} />
        {done ? (
          <span className="ps-band" aria-hidden="true" />
        ) : (
          <span
            className="ps-read"
            aria-hidden="true"
            style={{ "--done": readShare(text) } as CSSProperties}
          />
        )}
      </span>
      <span className="ps-meta">
        {done ? "Finished" : `${left} ${left === 1 ? "minute" : "minutes"} left`}
      </span>
    </Link>
  );
}
