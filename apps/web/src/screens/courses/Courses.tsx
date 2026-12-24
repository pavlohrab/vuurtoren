import { pct, plural } from "../../format.js";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileUp, GraduationCap, Plus } from "lucide-react";
import { useState } from "react";
import { Button, EmptyState, Meter, PageHead, RowLink, Skeleton, TextCover } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { CourseListItem } from "../../services/courseTypes.js";
import { ImportPackDialog } from "./CoursePacks.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import "./courses.css";
import { ADD_COURSE_ELSEWHERE } from "../../services/errors.js";
import { useBrowserAppAlone } from "../../platform/canAddTexts.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import { unitToContinue } from "./lastUnit.js";

/** Courses: the books you study along, with progress and a way to continue. */
export function Courses() {
  const services = useServices();
  const alone = useBrowserAppAlone();
  const [importing, setImporting] = useState(false);
  usePageHeader("Courses");
  const courses = useQuery({ queryKey: ["courses"], queryFn: () => services.courseList() });

  return (
    <div className="page page--list courses" data-look="0.5">
      <PageHead
        title={
          <>
            Courses <span className="beta-tag">Beta</span>
          </>
        }
        action={
          courses.data?.length ? (
            // Where a book can't be added, a course pack is the one way to add a course.
            alone ? (
              <Button onClick={() => setImporting(true)}>
                <Plus size={16} aria-hidden /> Add a course
              </Button>
            ) : (
              <Link to="/courses/import" className="k-btn k-btn--secondary">
                <Plus size={16} aria-hidden /> Add a course
              </Link>
            )
          ) : null
        }
      />
      {courses.isPending ? (
        <Skeleton style={{ height: 90, borderRadius: 10 }} />
      ) : courses.isError ? (
        <ErrorNotice
          title="The courses could not be loaded."
          error={courses.error}
          onRetry={() => void courses.refetch()}
        />
      ) : courses.data.length === 0 ? (
        <>
          <EmptyState
            icon={<GraduationCap size={20} />}
            title="No courses yet"
            description="You have no course yet. Press Add a course to add your course book or a course pack from your teacher."
            action={
              alone ? (
                <Button variant="primary" onClick={() => setImporting(true)}>
                  Add a course
                </Button>
              ) : (
                <Link to="/courses/import" className="k-btn k-btn--primary">
                  Add a course
                </Link>
              )
            }
          />
          {alone ? <p className="k-hint">{ADD_COURSE_ELSEWHERE}</p> : null}
        </>
      ) : (
        <>
          {alone ? <p className="k-hint">{ADD_COURSE_ELSEWHERE}</p> : null}
          {courses.data.map((c, i) => (
            <CourseBlock key={c.course.id} item={c} first={i === 0} />
          ))}
        </>
      )}
      {/* Until Add a course has its own Course pack tab. */}
      {!alone ? (
        <p className="cs-links">
          <Button variant="ghost" onClick={() => setImporting(true)}>
            <FileUp size={16} aria-hidden /> Import a course pack
          </Button>
        </p>
      ) : null}
      <ImportPackDialog open={importing} onOpenChange={setImporting} />
    </div>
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
