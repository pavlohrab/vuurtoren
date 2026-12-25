/** The units of a course with what is known and done in each. On a computer in wide rows. */
import { Link } from "@tanstack/react-router";
import { useContext } from "react";
import { ComputerFrameContext, Meter, RowLink } from "@app/ui";
import { pct, plural } from "../../format.js";
import type { CourseView, UnitRow } from "../../services/courseTypes.js";
import { SETTINGS_PLACES } from "../../services/errors.js";
import { SettingsButton } from "../../shell/SettingsButton.js";
import { unitToContinue } from "./lastUnit.js";

function UnitLine({
  courseId,
  row,
  current,
}: {
  courseId: string;
  row: UnitRow;
  current: boolean;
}) {
  const { unit, status } = row;
  const known = status.total > 0 ? `${pct(status.knownRatio)} known` : null;
  const done =
    status.exercisesTotal > 0
      ? `${status.exercisesDone} of ${plural(status.exercisesTotal, "exercise")}`
      : null;
  const computer = useContext(ComputerFrameContext);
  const link = (
    <Link
      to="/courses/$courseId/$unit"
      params={{ courseId, unit: String(unit.n) }}
      aria-current={(computer && current) || undefined}
    />
  );
  const title = <span dir="auto">{unit.title}</span>;
  if (!computer)
    return (
      <li>
        <RowLink
          link={link}
          label={title}
          line={[known, done].filter(Boolean).join(", ") || "No word list"}
        />
      </li>
    );
  return (
    <li data-current={current || undefined}>
      <RowLink
        link={link}
        label={
          <span className="cs-unit-name">
            <span className="cs-unit-n">Unit {unit.n}</span> {title}
          </span>
        }
        cols={[
          known ? <Meter key="bar" value={status.knownRatio * 100} /> : null,
          known ?? "No word list",
          done,
        ]}
      />
    </li>
  );
}

export function CourseUnits({ view: { course, units, ankiReady } }: { view: CourseView }) {
  const next = unitToContinue(course.id, units);
  return (
    <>
      <p className="cs-lede">
        Progress counts the words you know in each unit and the exercises you have done.
      </p>
      {!ankiReady ? (
        <div className="banner" role="note">
          <span>
            Open Settings → Cards and new words and press Sync from Anki to see how much of each
            unit you already know.
          </span>
          <SettingsButton go={SETTINGS_PLACES.words} />
        </div>
      ) : null}
      <ul className="k-list cs-units">
        {units.map((row) => (
          <UnitLine key={row.unit.n} courseId={course.id} row={row} current={row === next} />
        ))}
      </ul>
    </>
  );
}
