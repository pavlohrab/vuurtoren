import { pct, plural } from "../../format.js";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { GraduationCap, Plus } from "lucide-react";
import { useContext } from "react";
import {
  ComputerFrameContext,
  EmptyState,
  Meter,
  NextUp,
  PageSheet,
  RowLink,
  Skeleton,
  TextCover,
} from "@app/ui";
import { useServices } from "../../services/context.js";
import type { CourseListItem } from "../../services/courseTypes.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { CourseActions } from "./CourseActions.js";
import { useCourseNext } from "./CourseNext.js";
import { CourseUnits } from "./CourseUnits.js";
import "./courses.css";
import "./coursesComputer.css";
import { addCourseElsewhere, useCanAddCourse } from "../../platform/canAddTexts.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import { courseToContinue, unitToContinue } from "./lastUnit.js";

/** Courses: the books you study along, with progress and a way to continue. */
export function Courses() {
  const services = useServices();
  const noBook = useCanAddCourse() === "no";
  // Where a book can't be added, a course pack is the one way to add a course.
  const search = noBook ? { tab: "pack" } : {};
  usePageHeader("Courses");
  const computer = useContext(ComputerFrameContext);
  const courses = useQuery({ queryKey: ["courses"], queryFn: () => services.courseList() });
  const first = computer && courses.data ? courseToContinue(courses.data) : undefined;
  const id = first?.course.id ?? "";
  const view = useQuery({
    queryKey: ["course", id],
    queryFn: () => services.course(id),
    enabled: !!first,
  });
  const error = courses.error ?? (first ? view.error : null);
  const empty = courses.data?.length === 0;
  const shown = first ? (view.data ?? undefined) : undefined;
  const { waits, next } = useCourseNext("courses", shown, computer, !!error || empty);
  const add = (look: string) => (
    <Link to="/courses/import" search={search} className={`k-btn ${look}`}>
      Add a course
    </Link>
  );
  const none = {
    title: "No courses yet",
    line: `You have no course yet. Press Add a course to add ${
      noBook ? "" : "your textbook or "
    }a course pack from your teacher.`,
  };
  const elsewhere = noBook ? <p className="k-hint">{addCourseElsewhere()}</p> : null;

  return (
    <div className="page page--list courses" data-look="0.5">
      <PageSheet
        title={
          <>
            Courses <span className="beta-tag">Beta</span>
          </>
        }
        action={
          courses.data?.length || (!computer && courses.isPending) ? (
            <Link
              to="/courses/import"
              search={search}
              className="k-btn k-btn--secondary"
              // Its room is kept, so the sheet's line does not move.
              style={courses.isPending ? { visibility: "hidden" } : undefined}
            >
              <Plus size={16} aria-hidden /> Add a course
            </Link>
          ) : null
        }
        notice={
          error ? (
            <ErrorNotice
              title="The courses could not be loaded."
              error={error}
              onRetry={() => void (courses.isError ? courses : view).refetch()}
            />
          ) : null
        }
        waiting={waits}
        next={
          empty ? (
            <NextUp name={none.title} state={none.line} action={add("k-btn--primary k-btn--lg")} />
          ) : (
            next
          )
        }
        phone={
          empty ? (
            <>
              <EmptyState
                icon={<GraduationCap size={20} />}
                title={none.title}
                description={none.line}
                action={add("k-btn--primary")}
              />
              {elsewhere}
            </>
          ) : null
        }
      >
        {courses.isPending ? (
          <Skeleton style={{ height: computer ? 240 : 90 }} />
        ) : courses.isError ? null : empty ? (
          computer ? (
            elsewhere
          ) : null
        ) : (
          <>
            {elsewhere}
            {!computer ? (
              courses.data.map((c, i) => <CourseBlock key={c.course.id} item={c} first={i === 0} />)
            ) : (
              <>
                {shown ? (
                  <section aria-labelledby="cs-all">
                    <div className="cs-all">
                      <h2 id="cs-all" className="k-section-title">
                        All units of <span dir="auto">{shown.course.title}</span>
                      </h2>
                      <CourseActions view={shown} />
                    </div>
                    <CourseUnits view={shown} />
                  </section>
                ) : view.isPending ? (
                  <Skeleton style={{ height: 240 }} />
                ) : null}
                <OtherCourses items={courses.data.filter((c) => c !== first)} />
              </>
            )}
          </>
        )}
      </PageSheet>
    </div>
  );
}

/** On a computer the courses that are not on the sheet, each a row that opens its page. */
function OtherCourses({ items }: { items: readonly CourseListItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="cs-others" className="cs-others">
      <h2 id="cs-others" className="k-section-title">
        Your other courses
      </h2>
      <ul className="k-list cs-units">
        {items.map(({ course, unitCount, knownRatio }) => (
          <li key={course.id}>
            <RowLink
              link={<Link to="/courses/$courseId" params={{ courseId: course.id }} />}
              label={<span dir="auto">{course.title}</span>}
              cols={[
                knownRatio === null ? null : <Meter key="bar" value={knownRatio * 100} />,
                knownRatio === null ? "No word list" : `${pct(knownRatio)} known`,
                plural(unitCount, "unit"),
              ]}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One course: where you are in it, the words you know, and the way on. */
function CourseBlock({ item, first }: { item: CourseListItem; first: boolean }) {
  const services = useServices();
  const { id, title } = item.course;
  const view = useQuery({ queryKey: ["course", id], queryFn: () => services.course(id) });
  const next = view.data ? unitToContinue(id, view.data.units) : undefined;
  return (
    <section className="cs-course" aria-labelledby={`course-${id}`}>
      <div className="cs-course-top">
        {/* A drawing: the heading beside it says the title. */}
        <div aria-hidden="true">
          <TextCover title={title} kind="course" size="sm" showLabel={false} />
        </div>
        <div>
          <h2 id={`course-${id}`} className="cs-course-title" dir="auto">
            {title}
          </h2>
          <p className="cs-meta">
            {next ? (
              <>
                Unit {next.unit.n} of {item.unitCount}, <span dir="auto">{next.unit.title}</span>
              </>
            ) : (
              plural(item.unitCount, "unit")
            )}
          </p>
          {item.knownRatio !== null ? (
            <p className="cs-share">
              <Meter value={item.knownRatio * 100} label="Words known" />
              <span className="cs-meta">{pct(item.knownRatio)} of the words known</span>
            </p>
          ) : null}
          {next ? (
            <Link
              to="/courses/$courseId/$unit"
              params={{ courseId: id, unit: String(next.unit.n) }}
              className={`k-btn k-btn--${first ? "primary" : "secondary"}`}
            >
              <span>
                Continue with <span dir="auto">{next.unit.title}</span>
              </span>
            </Link>
          ) : null}
        </div>
      </div>
      <ul className="k-list">
        <li>
          <RowLink
            link={<Link to="/courses/$courseId" params={{ courseId: id }} />}
            label={
              <>
                All units of <span dir="auto">{title}</span>
              </>
            }
          />
        </li>
      </ul>
    </section>
  );
}
