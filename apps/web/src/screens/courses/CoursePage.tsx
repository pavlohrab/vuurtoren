import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useContext } from "react";
import { ComputerFrameContext, PageSheet, Skeleton } from "@app/ui";
import { useServices } from "../../services/context.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import { CourseActions } from "./CourseActions.js";
import { useCourseNext } from "./CourseNext.js";
import { CourseUnits } from "./CourseUnits.js";
import { unitToContinue } from "./lastUnit.js";
import "./courses.css";
import "./coursesComputer.css";
import { UpLink } from "../../shell/UpLink.js";

const toCourses = (
  <UpLink to="/courses">
    <ArrowLeft size={16} aria-hidden /> Courses
  </UpLink>
);

/** One course: its units with progress, and the way back to the outline editor. */
export function CourseRoute({ courseId }: { courseId: string }) {
  const services = useServices();
  const computer = useContext(ComputerFrameContext);
  usePageHeader("Courses");
  const course = useQuery({
    queryKey: ["course", courseId],
    queryFn: () => services.course(courseId),
  });
  const view = course.data ?? undefined;
  const { waits, next: onSheet } = useCourseNext("course", view, computer);
  if (course.isPending) {
    return (
      <div className="page page--list courses" data-look="0.5">
        {/* Its title comes with the course. The sheet has its height before that. */}
        <PageSheet
          key="wait"
          title={<Skeleton style={{ height: "1em", width: "min(420px, 80%)" }} />}
          focusOnOpen={false}
          back={toCourses}
          waiting={waits}
          phone={<Skeleton style={{ height: 44 }} />}
        >
          <Skeleton style={{ height: computer ? 240 : 120 }} />
        </PageSheet>
      </div>
    );
  }
  if (computer && course.isError)
    return (
      <div className="page page--list courses" data-look="0.5">
        <PageSheet
          key="failed"
          title="Courses"
          back={toCourses}
          notice={
            <ErrorNotice
              title="The courses could not be loaded."
              error={course.error}
              onRetry={() => void course.refetch()}
            />
          }
        />
      </div>
    );
  if (course.isError || !view) {
    return (
      <div className="page page--list courses" data-look="0.5">
        <PageSheet
          title="Course not found"
          back={
            <UpLink to="/courses">
              <ArrowLeft size={16} aria-hidden /> Back to your courses
            </UpLink>
          }
        />
      </div>
    );
  }
  const next = unitToContinue(courseId, view.units);
  return (
    <div className="page page--list courses" data-look="0.5">
      <PageSheet
        back={toCourses}
        title={<span dir="auto">{view.course.title}</span>}
        action={<CourseActions view={view} />}
        waiting={waits}
        next={onSheet}
        phone={
          next ? (
            <Link
              to="/courses/$courseId/$unit"
              params={{ courseId, unit: String(next.unit.n) }}
              className="k-btn k-btn--primary cs-continue"
            >
              <span>
                Continue with <span dir="auto">{next.unit.title}</span>
              </span>
            </Link>
          ) : null
        }
      >
        <CourseUnits view={view} />
      </PageSheet>
    </div>
  );
}
