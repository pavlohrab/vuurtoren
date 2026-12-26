import { useEffect } from "react";

/**
 * A file that is dropped where no page takes it: the browser would open it in the place of the app.
 * A page that takes files prevents the default of both events. One that listens on the window, as
 * Add text does, sets its own `dropEffect` too, since this may run first.
 */
export function useFileGuard(): void {
  useEffect(() => {
    const guard = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
      // The browser fills a file field with what is dropped on it.
      if (e.target instanceof HTMLInputElement && e.target.type === "file") return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", guard);
    window.addEventListener("drop", guard);
    return () => {
      window.removeEventListener("dragover", guard);
      window.removeEventListener("drop", guard);
    };
  }, []);
}
