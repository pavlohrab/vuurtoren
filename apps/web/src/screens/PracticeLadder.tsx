/**
 * What you can do with your words: four stages, Understand, Build, Write and Use (Use only with an
 * AI, or once a word got there): your words by stage, on Practice. The word card has its own list
 * (YourCardTab.tsx). Both read `practiceLadder`.
 */
import { useQuery } from "@tanstack/react-query";
import { STAGE_NAMES } from "@app/core";
import { plural } from "../format.js";
import { useServices } from "../services/context.js";

const PRACTISED: Record<string, string> = {
  understand: "understanding",
  build: "building sentences with",
  write: "writing",
};

/** The headline: the furthest stage words have reached, with its words this week. */
function headline(at: number[], week: number[]): { text: string; n: number; up: number } {
  const from = (s: number) => at.slice(s - 1).reduce((a, b) => a + b, 0);
  if (from(3) > 0) return { text: "write", n: from(3), up: week[2] ?? 0 };
  if (from(2) > 0) return { text: "build sentences with", n: from(2), up: week[1] ?? 0 };
  return { text: "understand", n: from(1), up: week[0] ?? 0 };
}

/** On Practice: your words by stage, one bar, and what's new this week. */
export function LadderBlock() {
  const services = useServices();
  const q = useQuery({
    queryKey: ["practice", "ladder"],
    queryFn: () => services.practiceLadder(),
    staleTime: 60_000,
  });
  const at = q.data?.at ?? [];
  const total = at.reduce((a, b) => a + b, 0);
  if (!q.data || total === 0) return null;
  const week = q.data.newThisWeek;
  const h = headline(at, week);
  return (
    <section className="stages-block" aria-labelledby="stages-h">
      <h2 id="stages-h" className="lessons-h">
        Your words
      </h2>
      <p className="stages-head">
        {/* What the answers show, no more: practiced, not "can". */}
        You&rsquo;ve practiced {PRACTISED[h.text] ?? h.text}{" "}
        <b>{h.n === 1 ? plural(1, "word") : `${h.n.toLocaleString("en")} words`}</b>.
        {h.up ? <span className="stages-up"> +{h.up.toLocaleString("en")} this week</span> : null}
      </p>
      <span className="stages-bar" aria-hidden>
        {at.map((n, i) => (
          <i key={i} data-stage={i + 1} style={{ width: `${(100 * n) / total}%` }} />
        ))}
      </span>
      <ul className="stages-legend">
        {at.map((n, i) => (
          <li key={i}>
            <i data-stage={i + 1} aria-hidden />
            {STAGE_NAMES[i]} {n.toLocaleString("en")}
            {week[i] && i > 0 ? <small className="stages-up"> +{week[i]}</small> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
