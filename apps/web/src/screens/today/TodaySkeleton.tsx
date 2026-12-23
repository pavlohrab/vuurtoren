/** The lesson card while the day is read: its own rows, so that nothing under it moves. */
import { Skeleton } from "@app/ui";
import { Bar, PlateRows } from "./PlateRows.js";

export function TodaySkeleton() {
  return (
    <>
      <span className="k-sr" role="status">
        Loading Today
      </span>
      <PlateRows
        view={null}
        title={null}
        line={
          <>
            <span>
              <Bar width="60%" />
            </span>
            <span>
              <Bar width="54%" />
            </span>
          </>
        }
        action={<span className="k-btn k-btn--lg td-act-wait k-skeleton" aria-hidden />}
        beam={{ lessons: 1, done: 0, lit: false }}
        busy
      />
    </>
  );
}

/** The week marks while the day is read: one bar. */
export function WeekWait() {
  return (
    <span className="td-week-wait" aria-hidden="true">
      <Skeleton style={{ width: "140px", height: "34px" }} />
    </span>
  );
}
