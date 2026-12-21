/**
 * A text's highlights and bookmarks (query key `["annotations", textId]`), and the changes to
 * them. A removal offers Undo in a toast; an addition shows none.
 */
import type { Annotation, HighlightColor } from "@app/db";
import { useToast } from "@app/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { recordError } from "../../../feedback/feedback.js";
import { errorText } from "../../../services/errors.js";
import { useServices } from "../../../services/context.js";

const NONE: Annotation[] = [];

export function useAnnotations(textId: string) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const key = useMemo(() => ["annotations", textId], [textId]);
  const q = useQuery({
    queryKey: key,
    queryFn: () => services.annotations?.(textId) ?? Promise.resolve(NONE),
  });
  const list = q.data ?? NONE;
  const bookmarks = useMemo(() => list.filter((a) => a.kind === "bookmark"), [list]);
  const highlights = useMemo(() => list.filter((a) => a.kind === "highlight"), [list]);

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: key }), [qc, key]);
  const failed = useCallback(
    (e: unknown) => {
      recordError(errorText(e));
      void refresh();
    },
    [refresh],
  );

  const add = useCallback(
    async (a: Omit<Annotation, "annId" | "createdAt">) => {
      if (!services.addAnnotation) throw new Error("This device cannot save annotations.");
      const id = await services.addAnnotation(a);
      await refresh();
      return id;
    },
    [services, refresh],
  );

  /** Undo of a removal: the same annotations back, with their ids, colors and notes. */
  const restore = useCallback(
    (as: readonly Annotation[]) => {
      if (!services.restoreAnnotation) return;
      Promise.all(as.map((a) => services.restoreAnnotation!(a))).then(refresh, failed);
    },
    [services, refresh, failed],
  );

  /** Removes them all at once, with one toast whose Undo brings them all back. */
  const remove = useCallback(
    (as: readonly Annotation[], toastTitle: string) => {
      if (!services.removeAnnotation || as.length === 0) return;
      const ids = new Set(as.map((a) => a.annId));
      // Off the screen at once; the services follow.
      qc.setQueryData<Annotation[]>(key, (old) => old?.filter((x) => !ids.has(x.annId)));
      Promise.all(as.map((a) => services.removeAnnotation!(a.annId))).then(refresh, failed);
      toast(toastTitle, undefined, { label: "Undo", onAct: () => restore(as) });
    },
    [services, qc, key, refresh, failed, toast, restore],
  );

  /** A highlight in another color: on the screen at once, the services follow. */
  const setColor = useCallback(
    (a: Annotation, color: HighlightColor) => {
      if (!services.setAnnotationColor || a.color === color) return;
      qc.setQueryData<Annotation[]>(key, (old) =>
        old?.map((x) => (x.annId === a.annId ? { ...x, color } : x)),
      );
      services.setAnnotationColor(a.annId, color).then(refresh, failed);
    },
    [services, qc, key, refresh, failed],
  );

  /** A highlight's note, or none for "": on the screen at once, the services follow. */
  const setNote = useCallback(
    (a: Annotation, note: string) => {
      if (!services.setAnnotationNote || (a.note ?? "") === note) return;
      qc.setQueryData<Annotation[]>(key, (old) =>
        old?.map((x) => {
          if (x.annId !== a.annId) return x;
          const next = { ...x };
          if (note) next.note = note;
          else delete next.note;
          return next;
        }),
      );
      services.setAnnotationNote(a.annId, note).then(refresh, failed);
    },
    [services, qc, key, refresh, failed],
  );

  return { list, bookmarks, highlights, add, remove, restore, setColor, setNote };
}
