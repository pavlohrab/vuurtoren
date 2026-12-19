/**
 * A text's highlights and bookmarks (query key `["annotations", textId]`), and the changes to
 * them. A removal offers Undo in a toast; an addition shows none.
 */
import type { Annotation } from "@app/db";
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

  const restore = useCallback(
    (a: Annotation) => {
      if (!services.restoreAnnotation) return;
      services.restoreAnnotation(a).then(refresh, failed);
    },
    [services, refresh, failed],
  );

  const remove = useCallback(
    (a: Annotation, toastTitle: string) => {
      if (!services.removeAnnotation) return;
      // Off the screen at once; the services follow.
      qc.setQueryData<Annotation[]>(key, (old) => old?.filter((x) => x.annId !== a.annId));
      services.removeAnnotation(a.annId).then(refresh, failed);
      toast(toastTitle, undefined, { label: "Undo", onAct: () => restore(a) });
    },
    [services, qc, key, refresh, failed, toast, restore],
  );

  return { list, bookmarks, highlights, add, remove, restore };
}
