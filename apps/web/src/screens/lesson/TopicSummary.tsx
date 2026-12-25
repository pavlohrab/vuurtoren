/** The page after practicing one grammar topic: it counts for the topic only. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Count, RESULT_RESTS } from "@app/ui";
import { plural } from "../../format.js";
import { moving, play as playSound, useFeel } from "../../practice/feel.js";
import { UpLink } from "../../shell/UpLink.js";
import { lessonCounts, rightFirst } from "../lessonCounts.js";
import type { SessionState } from "../practiceSession.js";
import { Arriving } from "./Session.js";
import "./lessonDone.css";

export function TopicSummary({
  state,
  topic,
  onAgain,
}: {
  state: SessionState;
  topic: { id: string; title: string };
  onAgain: () => void;
}) {
  const feel = useFeel();
  const done = lessonCounts(state).answered;
  const right = rightFirst(state);
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.querySelector("main.content")?.scrollTo?.({ top: 0 });
    head.current?.focus({ preventScroll: true });
    if (done > 0) playSound("done", feel);
    // Once, when the page comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A press that came with the lesson's last Continue does nothing here.
  const [cameAt] = useState(() => performance.now());
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Enter" && performance.now() < cameAt + RESULT_RESTS) e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [cameAt]);
  // Keys go the way the eye does: beside each other the filled button comes last, on top of the
  // other it comes first.
  const acts = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    const row = acts.current!;
    const look = () => {
      const [a, b] = row.children as HTMLCollectionOf<HTMLElement>;
      setStacked(a!.offsetTop !== b!.offsetTop);
    };
    look();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(look);
    watch.observe(row);
    return () => watch.disconnect();
  }, []);
  const again = (
    <Button key="again" size="lg" onClick={onAgain}>
      Practice again
    </Button>
  );
  const back = (
    <UpLink
      key="back"
      to="/grammar/$topic"
      params={{ topic: topic.id }}
      className="k-btn k-btn--primary k-btn--lg"
    >
      Back to {topic.title}
    </UpLink>
  );
  const number = (value: number, delay: number, label: string) => (
    <div>
      <b>
        <Count value={value} from={0} delay={delay} animated={moving(feel)} />
      </b>
      <span>{label}</span>
    </div>
  );
  return (
    <Arriving meet={false} className="ld" data-look="0.5">
      <div className="ld-top">
        <h1 className="page-title" tabIndex={-1} ref={head}>
          Practice done
        </h1>
        <p className="ld-topic">{topic.title}</p>
        <div className="ld-nums">
          {number(done, 0, "exercises done")}
          {number(right, 80, "right")}
        </div>
        {state.unchecked > 0 && right === done ? (
          <p>
            You made no mistakes, but the AI could not check {plural(state.unchecked, "sentence")}.
          </p>
        ) : null}
        {state.skipped > 0 ? (
          <p className="ld-small">
            {state.skipped} listening {state.skipped === 1 ? "exercise was" : "exercises were"}{" "}
            skipped, because this device has no Dutch voice.
          </p>
        ) : null}
      </div>
      <div className="ld-acts ld-acts-topic" ref={acts}>
        {stacked ? [back, again] : [again, back]}
      </div>
    </Arriving>
  );
}
