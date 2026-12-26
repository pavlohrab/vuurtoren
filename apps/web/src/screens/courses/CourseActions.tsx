/** The menu of a course and the dialogs it opens: add words, edit outline, export, delete. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Download, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, Dialog, useNativeMode, useToast } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { CourseView } from "../../services/courseTypes.js";
import { errorText } from "../../services/errors.js";
import { AddWordsDialog } from "./AddWordsDialog.js";
import { CourseMenu } from "./CourseMenu.js";
import { ExportPackDialog } from "./CoursePacks.js";

export function CourseActions({ view: { course: c, units } }: { view: CourseView }) {
  const courseId = c.id;
  const services = useServices();
  const native = useNativeMode();
  const [adding, setAdding] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: () => services.deleteCourse(courseId),
    onSuccess: async () => {
      await navigate({ to: "/courses", replace: true });
      await qc.invalidateQueries({ queryKey: ["courses"] });
      toast("Course deleted");
    },
    onError: (e) => toast("Could not delete the course", errorText(e)),
  });
  const missing = units.reduce((n, r) => n + r.status.missing, 0);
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
    <>
      <CourseMenu title={c.title} items={menu} />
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
    </>
  );
}
