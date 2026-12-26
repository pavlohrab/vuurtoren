/** The page after practicing one grammar topic: it counts for the topic only. */
import { Link } from "@tanstack/react-router";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  ComputerFrameContext,
  Count,
  PhoneSheet,
  RESULT_RESTS,
  RowLink,
  shortcutBlocked,
} from "@app/ui";
import { plural } from "../../format.js";
import { moving, play as playSound, useFeel } from "../../practice/feel.js";
import { UpLink } from "../../shell/UpLink.js";
import { lessonCounts, rightFirst } from "../lessonCounts.js";
import type { SessionState } from "../practiceSession.js";
import { useKeysThatFit } from "./keysThatFit.js";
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
  // Keys go the way the eye does: beside each other the filled button comes last, on top of the
  // other it comes first.
  const acts = useRef<HTMLDivElement>(null);
  useKeysThatFit(acts);
  // A press that came with the lesson's last Continue does nothing here. On a computer Enter then
  // presses the filled button, and so does Esc.
  const computer = useContext(ComputerFrameContext);
  const [cameAt] = useState(() => performance.now());
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== "Escape") return;
      if (e.key === "Enter" && performance.now() < cameAt + RESULT_RESTS) return e.preventDefault();
      if (!computer || e.repeat || shortcutBlocked(e)) return;
      if (e.key === "Enter" && e.target instanceof Element && e.target.closest("button,a,input"))
        return;
      e.preventDefault();
      acts.current?.querySelector<HTMLElement>(".k-btn--primary")?.click();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [computer, cameAt]);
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
      {computer && feel.keysForAnswers ? (
        <>
          {" "}
          <kbd className="ex-key" aria-hidden>
            Enter
          </kbd>
        </>
      ) : null}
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
    <Arriving meet={false} className="ld ld--sheet" data-look="0.5">
      <PhoneSheet>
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
              You made no mistakes, but the AI could not check {plural(state.unchecked, "sentence")}
              .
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
      </PhoneSheet>
      {computer ? (
        <div className="ld-under">
          <ul className="k-list">
            <li>
              <RowLink label="All grammar topics" link={<Link to="/grammar" />} />
            </li>
          </ul>
        </div>
      ) : null}
    </Arriving>
  );
}
