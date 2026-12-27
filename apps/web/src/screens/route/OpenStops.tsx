/** The stops on the sheet of a computer, beside the map. One is open at a time. */
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { STOP_NAMES, STOPS, type StopLevel } from "@app/core";
import { Goals, motionAttr, Skeleton, TextWait, useMotion } from "@app/ui";
import type { RouteView } from "../../services/types.js";
import { goalsOf } from "../../shell/routeGoals.js";
import { PAGE_OF } from "../today/TodayRoute.js";
import { GoOn } from "./GoOn.js";
import { factsOf, type StopFacts } from "./stopFacts.js";
import "./openStops.css";

/** The open stop: the learner's place until another one is chosen. The map and the list share it. */
export function useOpenStop(route: RouteView | undefined) {
  const [chosen, setChosen] = useState<StopLevel | "none" | null>(null);
  // Each press on the map counts, so a second one on the same lighthouse brings its stop into view.
  const [show, setShow] = useState<{ stop: StopLevel } | null>(null);
  const open = chosen === "none" ? undefined : (chosen ?? route?.state.place);
  return {
    open,
    show,
    toggle: (stop: StopLevel) => setChosen(stop === open ? "none" : stop),
    fromMap: (stop: StopLevel) => {
      setChosen(stop);
      setShow({ stop });
    },
    follow: () => setChosen(null),
  };
}

const n = (count: number) => count.toLocaleString("en-US");

/** The goals: links with bars where they still count, else what they were or will be. */
function StopGoals({ facts: { status, goals, times, waits } }: { facts: StopFacts }) {
  if (status === "skipped") return null;
  const all = goalsOf(goals).map((g) => ({ ...g, started: undefined }));
  if (status === "current" || status === "left")
    return (
      <Goals
        as="stack"
        goals={all}
        times={times}
        timesWait={waits}
        link={(g) => <Link to={PAGE_OF[g.key]} />}
      />
    );
  return (
    <ul className="rt-asks">
      {all.map((g) => (
        <li key={g.key}>
          <b>{g.name}</b>{" "}
          <span>
            {status === "later"
              ? `${n(g.need)}${g.unit || " words"}`
              : `${n(g.have)} of ${n(g.need)}${g.unit}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function OpenStops({
  route,
  timing,
  open,
  show,
  toggle,
  follow,
}: { route: RouteView; timing: boolean } & ReturnType<typeof useOpenStop>) {
  const id = useId();
  const moves = useMotion();
  const list = useRef<HTMLOListElement>(null);
  const [asking, setAsking] = useState<StopLevel | null>(null);
  const { place } = route.state;

  const item = (stop: StopLevel) => list.current!.children[STOPS.indexOf(stop)]!;
  const shown = useRef(show);
  const bring = () => {
    if (!show || shown.current === show) return;
    shown.current = show;
    item(show.stop).scrollIntoView?.({ block: "nearest", behavior: moves ? "smooth" : "auto" });
  };
  // With motion the stops above and below still move: then it waits for the end of that.
  const opening = useRef(open);
  useEffect(() => {
    const changed = opening.current !== open;
    opening.current = open;
    if (!moves || !changed) bring();
  });

  // After Go on the button that was pressed is away, so the focus goes to the new place.
  const [movedTo, setMovedTo] = useState<StopLevel | null>(null);
  useEffect(() => {
    if (movedTo !== place) return;
    item(place).querySelector<HTMLElement>("h2 button")!.focus();
  }, [movedTo, place]);

  return (
    <ol
      ref={list}
      className="rt-stops"
      aria-label="Your route"
      {...motionAttr(moves)}
      onTransitionEnd={(e) => {
        if (e.propertyName === "grid-template-rows") bring();
      }}
    >
      {factsOf(route, asking, timing).map((facts) => {
        const { stop, status, anki, line, waits, note, onTo } = facts;
        const current = status === "current";
        return (
          <li key={stop} aria-labelledby={`${id}-${stop}`} data-open={stop === open || undefined}>
            <h2>
              <button
                type="button"
                id={`${id}-${stop}`}
                aria-expanded={stop === open}
                aria-controls={`${id}-${stop}-in`}
                onClick={() => toggle(stop)}
              >
                <b>{stop}</b> <span lang="nl">{STOP_NAMES[stop]}</span>
                <ChevronDown size={18} aria-hidden />
              </button>
            </h2>
            <div className="rt-body" id={`${id}-${stop}-in`} inert={stop !== open}>
              <div>
                <div className="rt-in">
                  {line ? <p>{line}</p> : null}
                  <StopGoals facts={facts} />
                  {/* With words in Anki the note would be "This is an estimate." and nothing more. */}
                  {note && !anki ? (
                    <p className="rt-note">{waits ? <TextWait>{note}</TextWait> : note}</p>
                  ) : null}
                  {current || onTo ? (
                    <div className="rt-acts">
                      {current ? (
                        <Link to="/" className="k-btn k-btn--primary k-btn--lg">
                          Open Today
                        </Link>
                      ) : null}
                      {onTo ? (
                        <GoOn
                          from={stop}
                          to={onTo}
                          className="k-btn k-btn--secondary k-btn--lg"
                          onAsk={setAsking}
                          onMoved={() => {
                            follow();
                            setMovedTo(onTo);
                          }}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Four closed rows while the route loads. */
export const OpenStopsWait = () => (
  <div className="rt-wait" aria-hidden="true">
    {STOPS.map((stop) => (
      <span key={stop}>
        <Skeleton style={{ width: "min(240px, 70%)", height: 20 }} />
      </span>
    ))}
  </div>
);
