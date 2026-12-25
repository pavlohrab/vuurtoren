/**
 * The top of Progress: the way to the next level, with its goals. A phone has a plate with the
 * strip of the coast. A computer has it on the page's sheet, beside the map.
 */
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check } from "lucide-react";
import { useContext, useEffect, useId, useState } from "react";
import {
  ComputerFrameContext,
  Count,
  Goals,
  motionAttr,
  NoticeLine,
  Plate,
  RouteStrip,
  Skeleton,
  useMotion,
} from "@app/ui";
import { useFeel } from "../../practice/feel.js";
import { writeLocal } from "../../storage/local.js";
import { wordsToBuild } from "../../services/progressData.js";
import type { RouteView } from "../../services/types.js";
import { retryToHeading } from "../../shell/focusHeading.js";
import { MoveWordsLine } from "../../shell/MoveWordsLine.js";
import { atOf, goalsOf, routeReached, stopsOf } from "../../shell/routeGoals.js";
import { NEW_TEXTS } from "../../texts050.js";
import { PAGE_OF } from "../today/TodayRoute.js";
import { useRoute } from "../today/useRoute.js";
import { GoalBar } from "./GoalBar.js";
import { goalSentence, goalText } from "./goalText.js";
import { useRoll, useWordRungs } from "./reads.js";
import "./plate.css";

const SEEN = "vuurtoren.progress.seen";
const n = (count: number) => count.toLocaleString("en-US");

/** The goals that were full on an earlier visit; null before the first. */
function seenFull(): string[] | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(SEEN) ?? "null");
    return Array.isArray(kept) ? (kept as string[]) : null;
  } catch {
    return null;
  }
}

export function ProgressPlate() {
  const desk = useContext(ComputerFrameContext);
  const q = useRoute();
  const roll = useRoll(q.isFetchedAfterMount);
  if (q.data) return <PlateOf route={q.data} roll={roll} />;
  if (desk) return q.isError ? <DeskFailed onRetry={() => retryToHeading(q.refetch)} /> : <DeskWait />;
  // The plate's room, so nothing moves when it comes. Failed, it says nothing.
  return (
    <div className={q.isError ? "pl-room pl-none" : "pl-room"} aria-hidden="true">
      <Skeleton style={{ height: "100%" }} />
    </div>
  );
}

/** The line that Today has for this, in the room of the goals, so the sheet keeps its height. */
const DeskFailed = ({ onRetry }: { onRetry: () => void }) => (
  <div className="pl-desk" data-look="0.5">
    <NoticeLine tone="problem" action={{ label: "Try again", onAct: onRetry }}>
      {NEW_TEXTS.goalsFailed}
    </NoticeLine>
  </div>
);

/** The goals on their way: a title, three goals and what is left. As high as they are. */
const DeskWait = () => (
  <div className="pl-desk" aria-hidden="true">
    <Skeleton style={{ width: "min(280px, 80%)", height: 34 }} />
    <div className="pl-desk-wait">
      {[0, 1, 2].map((i) => (
        <span key={i}>
          <Skeleton style={{ width: "50%", height: 14 }} />
          <Skeleton style={{ height: 6 }} />
        </span>
      ))}
    </div>
    <Skeleton style={{ width: "90%", height: 14 }} />
  </div>
);

function PlateOf({ route, roll }: { route: RouteView; roll: boolean }) {
  const id = useId();
  const desk = useContext(ComputerFrameContext);
  const { movement } = useFeel();
  const moves = useMotion(movement);
  const { state, current } = route;
  const goals = goalsOf(current).map((g) => ({
    ...g,
    id: `${current.stop}:${g.key}`,
    full: g.need > 0 && g.have >= g.need,
  }));
  const full = goals.filter((g) => g.full).map((g) => g.id);
  const [seen] = useState(seenFull);
  const fills = (g: (typeof goals)[number]) => g.full && seen !== null && !seen.includes(g.id);
  const kept = full.join();
  useEffect(() => {
    const all = new Set([...(seenFull() ?? []), ...(kept ? kept.split(",") : [])]);
    writeLocal(SEEN, JSON.stringify([...all]));
  }, [kept]);
  const reached = routeReached(state);
  const title = reached ? "B2 reached" : `On your way to ${state.place}`;
  const line = current.words ? (desk ? goalSentence : goalText)(current.words) : null;
  const next = current.words ? (
    <>
      {line ? <p className="pl-next">{line}</p> : null}
      <Build parts={current.words.parts} />
    </>
  ) : (
    <MoveWordsLine />
  );
  if (desk)
    return (
      <section className="pl-desk" data-look="0.5" aria-labelledby={id}>
        <h2 className="pl-title" id={id}>
          {title}
        </h2>
        <Goals
          as="stack"
          goals={goals}
          link={(g) => <Link to={PAGE_OF[g.key]} />}
          roll={roll}
          fill={goals.filter(fills).map((g) => g.key)}
          motion={movement}
        />
        {next}
      </section>
    );
  const at = atOf(route);
  return (
    <section className="pl" data-look="0.5" aria-labelledby={id} {...motionAttr(moves)}>
      <Plate as="div">
        <div className="pl-head">
          <h2 className="pl-title" id={id}>
            {title}
          </h2>
          <Link to="/route" className="k-link k-link--sm">
            Your route <ArrowRight size={14} aria-hidden />
          </Link>
        </div>
        <RouteStrip stops={stopsOf(route)} at={at} upTo={340} />
        <ul className="pl-goals" data-two={goals.length === 2 || undefined}>
          {goals.map((g) => (
            <li key={g.key}>
              <span aria-hidden="true">{g.name}</span>
              <b aria-hidden="true">
                <Count value={g.have} animated={roll} />
                {g.full ? <Check className="pl-tick" size={16} aria-hidden /> : null}
              </b>
              <span aria-hidden="true">{`of ${n(g.need)}${g.unit}`}</span>
              <GoalBar
                name={g.name}
                said={`${n(g.have)} of ${n(g.need)}${g.unit}`}
                have={g.have}
                need={g.need}
                fill={fills(g)}
              />
            </li>
          ))}
        </ul>
        {next}
      </Plate>
    </section>
  );
}

/** A lesson of the words that wait for Build, while the goal waits for them. */
function Build({ parts }: { parts: NonNullable<RouteView["current"]["words"]>["parts"] }) {
  const rows = useWordRungs();
  const part = parts.find((p) => p.rung === 2 && p.have < p.need);
  if (!part) return null;
  const keys = rows.data ? wordsToBuild(rows.data, part.level, 10) : [];
  if (rows.data && keys.length === 0) return null;
  const label = `Practice building ${part.level} words`;
  // Its room is kept until the words are known.
  const wait = !rows.data;
  return (
    <>
      {wait ? (
        <span className="k-link k-link--sm pl-build pl-none" aria-hidden="true">
          {label}
        </span>
      ) : (
        <Link
          to="/practice"
          search={{ words: keys.join(","), rung: "2", start: "1" }}
          className="k-link k-link--sm pl-build"
        >
          {label} <ArrowRight size={14} aria-hidden />
        </Link>
      )}
      <p className={wait ? "k-hint pl-none" : "k-hint"} aria-hidden={wait || undefined}>
        A word counts after you get it right on 2 different days.
      </p>
    </>
  );
}
