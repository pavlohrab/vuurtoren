/** Enter on Today starts the lesson. */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { startNext } from "./startNext.js";

/** What has its own use for Enter. */
const TAKES_ENTER =
  "a[href], button, input, select, textarea, summary, [contenteditable], [role=button], [role=tab], [role=switch]";
const OPEN = "[role=dialog], [role=alertdialog], [role=menu]";

export function useEnterStarts(anki: boolean) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  useEffect(() => {
    // Pressed twice before the page has changed, it still starts one.
    let started = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.repeat || e.defaultPrevented || e.isComposing || started) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.target instanceof Element && e.target.closest(TAKES_ENTER)) return;
      if (document.querySelector(OPEN)) return;
      started = true;
      void startNext(qc, navigate, anki);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [qc, navigate, anki]);
}
