import { SettingsButton } from "../../shell/SettingsButton.js";
import { SETTINGS_PLACES, errorText } from "../../services/errors.js";
import { pct, plural } from "../../format.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Download, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, Dialog, PageHead, RowLink, Skeleton, useNativeMode, useToast } from "@app/ui";
import { useServices } from "../../services/context.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import type { UnitRow } from "../../services/courseTypes.js";
import { CourseMenu } from "./CourseMenu.js";
import { AddWordsDialog } from "./AddWordsDialog.js";
import { ExportPackDialog } from "./CoursePacks.js";
import { unitToContinue } from "./lastUnit.js";
import "./courses.css";
import { UpLink } from "../../shell/UpLink.js";

function UnitLine({ courseId, row }: { courseId: string; row: UnitRow }) {
  const { unit, status } = row;
  const known = status.total > 0 ? `${pct(status.knownRatio)} known` : null;
  const done =
    status.exercisesTotal > 0
      ? `${status.exercisesDone} of ${plural(status.exercisesTotal, "exercise")}`
      : null;
  return (
    <li>
      <RowLink
        link={<Link to="/courses/$courseId/$unit" params={{ courseId, unit: String(unit.n) }} />}
        label={<span dir="auto">{unit.title}</span>}
        line={[known, done].filter(Boolean).join(", ") || "No word list"}
      />
    </li>
  );
}

/** One course: its units with progress, and the way back to the outline editor. */
export function CourseRoute({ courseId }: { courseId: string }) {
  const services = useServices();
  const native = useNativeMode();
  const [adding, setAdding] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  usePageHeader("Courses");
  const remove = useMutation({
    mutationFn: () => services.deleteCourse(courseId),
    onSuccess: async () => {
      await navigate({ to: "/courses", replace: true });
      await qc.invalidateQueries({ queryKey: ["courses"] });
      toast("Course deleted");
    },
    onError: (e) => toast("Could not delete the course", errorText(e)),
  });
  const course = useQuery({
    queryKey: ["course", courseId],
    queryFn: () => services.course(courseId),
  });
  if (course.isPending) {
    return (
      <div className="page page--list courses" data-look="0.5">
        <Skeleton style={{ height: 120, borderRadius: 10 }} />
      </div>
    );
  }
  if (course.isError || !course.data) {
    return (
      <div className="page page--list courses" data-look="0.5">
        <PageHead
          title="Course not found"
          back={<UpLink to="/courses">Back to your courses</UpLink>}
        />
      </div>
    );
  }
  const { units, course: c, ankiReady } = course.data;
  const missing = units.reduce((n, r) => n + r.status.missing, 0);
  const next = unitToContinue(courseId, units);
  // These dialogs leave the page when they close, and the focus would be lost with them.
  const back = (set: (open: boolean) => void) => (open: boolean) => {
    set(open);
    if (!open)
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(".courses .lib-menu-btn")?.focus(),
      );
  };
  const menu = [
    ...(missing > 0
      ? [
          {
            label: `Add all course words to ${native ? "my words" : "Anki"}`,
            icon: <Plus size={16} aria-hidden />,
            onSelect: () => setAdding(true),
          },
        ]
      : []),
    {
      label: "Edit outline",
      icon: <Pencil size={16} aria-hidden />,
      onSelect: () => void navigate({ to: "/courses/$courseId/edit", params: { courseId } }),
    },
    {
      label: "Export course pack",
      icon: <Download size={16} aria-hidden />,
      onSelect: () => setExporting(true),
    },
    {
      label: "Delete course",
      icon: <Trash2 size={16} aria-hidden />,
      danger: true,
      onSelect: () => setDeleting(true),
    },
  ];
  return (
    <div className="page page--list courses" data-look="0.5">
      <PageHead
        back={
          <UpLink to="/courses">
            <ArrowLeft size={16} aria-hidden /> Courses
          </UpLink>
        }
        title={<span dir="auto">{c.title}</span>}
        action={<CourseMenu title={c.title} items={menu} />}
      />
      {next ? (
        <Link
          to="/courses/$courseId/$unit"
          params={{ courseId, unit: String(next.unit.n) }}
          className="k-btn k-btn--primary"
        >
          <span>
            Continue with <span dir="auto">{next.unit.title}</span>
          </span>
        </Link>
      ) : null}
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
      {adding ? (
        <AddWordsDialog
          courseId={courseId}
          scope="all"
          open={adding}
          onOpenChange={back(setAdding)}
        />
      ) : null}
      {exporting ? (
        <ExportPackDialog courseId={courseId} open={exporting} onOpenChange={back(setExporting)} />
      ) : null}
      <Dialog
        open={deleting}
        onOpenChange={setDeleting}
        alert
        title="Delete this course?"
        description={`"${c.title}" and its exercises are removed. Its texts stay in Your texts.`}
      >
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <Button data-dialog-cancel="" onClick={() => setDeleting(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              remove.mutate();
              setDeleting(false);
            }}
          >
            Delete
          </Button>
        </div>
      </Dialog>
      <ul className="k-list">
        {units.map((row) => (
          <UnitLine key={row.unit.n} courseId={courseId} row={row} />
        ))}
      </ul>
    </div>
  );
}
