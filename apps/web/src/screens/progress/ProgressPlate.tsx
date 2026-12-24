/** The top of Progress: the way to the next level, with its goals. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { STOPS } from "@app/core";
import { Count, motionAttr, Plate, RouteStrip, Skeleton, type StopLook, useMotion } from "@app/ui";
import { useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import { wordsToBuild } from "../../services/progressData.js";
import type { RouteView } from "../../services/types.js";
import { MoveWordsLine } from "../../shell/MoveWordsLine.js";
import { GoalBar } from "./GoalBar.js";
import { goalText } from "./goalText.js";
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

/** The goals in the order they are shown; with words in Anki there is no words goal (197). */
function goalsOf({ stop, words, grammar, reading }: RouteView["current"]) {
  return [
    ...(words ? [{ key: "words", name: `Words for ${stop}`, ...words, unit: "" }] : []),
    { key: "Grammar", name: "Grammar", ...grammar, unit: " topics" },
    { key: "Reading", name: "Reading", ...reading, unit: " words" },
  ].map((g) => ({ ...g, id: `${stop}:${g.key}`, full: g.need > 0 && g.have >= g.need }));
}

function stopsOf({ state }: RouteView) {
  const here = STOPS.indexOf(state.place);
  return state.stops.map(({ stop, reachedAt }, i) => ({
    stop,
    look: (i === here
      ? "next"
      : reachedAt !== null
        ? "lit"
        : i < here
          ? "past"
          : "later") as StopLook,
  }));
}

export function ProgressPlate() {
  const services = useServices();
  const q = useQuery({ queryKey: ["route"], queryFn: () => services.route() });
  const roll = useRoll(q.isFetchedAfterMount);
  if (q.data) return <PlateOf route={q.data} roll={roll} />;
  // The plate's room, so nothing moves when it comes. Failed, it says nothing.
  return (
    <div className={q.isError ? "pl-room pl-none" : "pl-room"} aria-hidden="true">
      <Skeleton style={{ height: "100%" }} />
    </div>
  );
}

function PlateOf({ route, roll }: { route: RouteView; roll: boolean }) {
  const id = useId();
  const moves = useMotion(useFeel().movement);
  const { state, current } = route;
  const goals = goalsOf(current);
  const full = goals.filter((g) => g.full).map((g) => g.id);
  const [seen] = useState(seenFull);
  const kept = full.join();
  useEffect(() => {
    const all = new Set([...(seenFull() ?? []), ...(kept ? kept.split(",") : [])]);
    localStorage.setItem(SEEN, JSON.stringify([...all]));
  }, [kept]);
  const reached = state.place === "B2" && state.stops.at(-1)!.reachedAt !== null;
  const line = current.words ? goalText(current.words) : null;
  const at =
    goals.reduce((sum, g) => sum + (g.need ? Math.min(1, g.have / g.need) : 0), 0) / goals.length;
  return (
    <section className="pl" data-look="0.5" aria-labelledby={id} {...motionAttr(moves)}>
      <Plate as="div">
        <div className="pl-head">
          <h2 className="pl-title" id={id}>
            {reached ? "B2 reached" : `On your way to ${state.place}`}
          </h2>
          <Link to={"/route" as string} className="k-link k-link--sm">
            Your route <ArrowRight size={14} aria-hidden />
          </Link>
        </div>
        <RouteStrip stops={stopsOf(route)} at={at} />
        <ul className="pl-goals" data-two={goals.length === 2 || undefined}>
          {goals.map((g) => (
            <li key={g.key}>
              <span>{g.name}</span>
              <b>
                <Count value={g.have} animated={roll} />
                {g.full ? <Check className="pl-tick" size={16} aria-hidden /> : null}
              </b>
              <span>{`of ${n(g.need)}${g.unit}`}</span>
              <GoalBar
                name={g.name}
                said={`${n(g.have)} of ${n(g.need)}${g.unit}`}
                have={g.have}
                need={g.need}
                fill={g.full && seen !== null && !seen.includes(g.id)}
              />
            </li>
          ))}
        </ul>
        {current.words ? (
          <>
            {line ? <p className="pl-next">{line}</p> : null}
            <Build parts={current.words.parts} />
          </>
        ) : (
          <MoveWordsLine />
        )}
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
  if (!rows.data)
    return (
      <span className="k-link k-link--sm pl-build pl-none" aria-hidden="true">
        {label}
      </span>
    );
  return (
    <Link
      to="/practice"
      search={{ words: keys.join(","), start: "1" }}
      className="k-link k-link--sm pl-build"
    >
      {label} <ArrowRight size={14} aria-hidden />
    </Link>
  );
}
