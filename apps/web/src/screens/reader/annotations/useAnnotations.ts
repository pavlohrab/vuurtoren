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

  /** As `failed`, and it says so: what the learner made is not saved. */
  const notSaved = useCallback(
    (kind: Annotation["kind"], e: unknown) => {
      failed(e);
      toast(
        kind === "bookmark"
          ? "The bookmark could not be saved."
          : "The highlight could not be saved.",
        errorText(e),
      );
    },
    [failed, toast],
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
      if (!services.restoreAnnotation || !as[0]) return;
      const { kind } = as[0];
      Promise.all(as.map((a) => services.restoreAnnotation!(a))).then(refresh, (e: unknown) =>
        notSaved(kind, e),
      );
    },
    [services, refresh, notSaved],
  );

  /** Removes them all at once, with one toast whose Undo brings them all back. */
  const remove = useCallback(
    (as: readonly Annotation[], toastTitle: string) => {
      if (!services.removeAnnotation || as.length === 0) return;
      const ids = new Set(as.map((a) => a.annId));
      // Off the screen at once; the services follow.
      qc.setQueryData<Annotation[]>(key, (old) => old?.filter((x) => !ids.has(x.annId)));
      const takeBack = toast(toastTitle, undefined, { label: "Undo", onAct: () => restore(as) });
      Promise.all(as.map((a) => services.removeAnnotation!(a.annId))).then(
        refresh,
        (e: unknown) => {
          // They are still there: the toast that says they went goes itself.
          takeBack();
          notSaved(as[0]!.kind, e);
        },
      );
    },
    [services, qc, key, refresh, notSaved, toast, restore],
  );

  /** A highlight in another color: on the screen at once, the services follow. */
  const setColor = useCallback(
    (a: Annotation, color: HighlightColor) => {
      if (!services.setAnnotationColor || a.color === color) return;
      qc.setQueryData<Annotation[]>(key, (old) =>
        old?.map((x) => (x.annId === a.annId ? { ...x, color } : x)),
      );
      services
        .setAnnotationColor(a.annId, color)
        .then(refresh, (e: unknown) => notSaved(a.kind, e));
    },
    [services, qc, key, refresh, notSaved],
  );

  /**
   * A highlight's note, or none for "": "saved", or "failed" and a toast says so. "gone" is the
   * same when another device removed the highlight: a note on it is nowhere.
   */
  const setNote = useCallback(
    async (a: Annotation, note: string): Promise<"saved" | "failed" | "gone"> => {
      if ((a.note ?? "") === note) return "saved";
      try {
        if (!services.setAnnotationNote) throw new Error("This device cannot save annotations.");
        await services.setAnnotationNote(a.annId, note);
      } catch (e) {
        notSaved(a.kind, e);
        return "failed";
      }
      await refresh();
      if (qc.getQueryData<Annotation[]>(key)?.some((x) => x.annId === a.annId)) return "saved";
      toast("The highlight could not be saved.");
      return "gone";
    },
    [services, qc, key, refresh, notSaved, toast],
  );

  return { list, bookmarks, highlights, add, remove, restore, setColor, setNote };
}
