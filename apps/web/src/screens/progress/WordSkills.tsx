/** Words by skill: how many words got to Understand, Build, Write and Use. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useId } from "react";
import { STAGE_NAMES } from "@app/core";
import { Count, SectionHead, Skeleton } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { SkillCounts } from "../../services/progressData.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { GoalBar } from "./GoalBar.js";
import { useRoll } from "./reads.js";
import "./plate.css";
import { OPENED } from "../../shell/pages.js";

const n = (count: number) => count.toLocaleString("en-US");

export function WordSkills() {
  const services = useServices();
  const id = useId();
  const q = useQuery({ queryKey: ["wordSkills"], queryFn: () => services.wordSkills() });
  const roll = useRoll(q.isFetchedAfterMount);
  // Words in Anki: the section is not there (197).
  if (q.data === null) return null;
  return (
    <section className="pl-words" data-look="0.5" aria-labelledby={id}>
      <SectionHead
        id={id}
        title="Words"
        action={
          <Link to="/words" state={OPENED} className="k-link k-link--sm">
            All your words <ArrowRight size={14} aria-hidden />
          </Link>
        }
      />
      {q.data ? (
        <Ladder counts={q.data} roll={roll} />
      ) : q.isError ? (
        <ErrorNotice
          title="Your word counts could not be loaded."
          error={q.error}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <ul className="pl-ladder" aria-hidden="true">
          {STAGE_NAMES.map((name) => (
            <li key={name}>
              <Skeleton style={{ height: "0.9em", gridColumn: "1 / -1" }} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Ladder({ counts, roll }: { counts: SkillCounts; roll: boolean }) {
  const { understand, build, write, use, total, week } = counts;
  // On the first day the rows keep their 0 and have no bar: the plate draws the empty goals.
  const first = understand + build + write === 0;
  const rows = [
    { have: understand, week: week.understand },
    { have: build, week: week.build },
    { have: write, week: week.write },
    { have: use, week: 0 },
  ];
  return (
    <ul className="pl-ladder">
      {rows.map((row, i) => (
        <li key={STAGE_NAMES[i]}>
          <span>
            {/* The bar says the name with its number. */}
            <span aria-hidden={!first && row.have !== null ? true : undefined}>
              {STAGE_NAMES[i]}
            </span>
            {row.week ? (
              <small
                aria-hidden={!first && row.have !== null ? true : undefined}
              >{`+${n(row.week)} this week`}</small>
            ) : null}
          </span>
          {row.have === null ? (
            <span className="pl-ai">With AI</span>
          ) : (
            <>
              {first ? (
                <span />
              ) : (
                <GoalBar
                  name={STAGE_NAMES[i]!}
                  said={`${n(row.have)} ${row.have === 1 ? "word" : "words"}${row.week ? `, +${n(row.week)} this week` : ""}`}
                  have={row.have}
                  need={total}
                />
              )}
              <b aria-hidden={first ? undefined : true}>
                <Count value={row.have} animated={roll} />
              </b>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
