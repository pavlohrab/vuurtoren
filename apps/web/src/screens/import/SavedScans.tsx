import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button, Dialog } from "@app/ui";
import type { PageScanner, SavedScan } from "../../platform/pageScan.js";

/** The query of the scans kept on the phone; invalidated after every scan import ends. */
export const SAVED_SCANS_KEY = ["page-scan", "list"] as const;

const pagesLabel = (n: number) => (n === 1 ? "1 page" : `${n} pages`);

/**
 * Scans kept on the phone that are not in the library yet (no language server answered, the import
 * failed, Android closed the app while the scanner was open): Finish adds one, Delete removes
 * its pages from the phone. Nothing when there are none. `waits`: why Finish can't run now.
 * `adding`: the scans being added now, left out so Delete can't take their pages mid-way.
 */
export function SavedScans({
  scanner,
  canFinish,
  waits,
  adding,
  onFinish,
}: {
  scanner: PageScanner;
  canFinish: boolean;
  waits: string | null;
  adding: ReadonlySet<string>;
  onFinish: (s: SavedScan) => void;
}) {
  const qc = useQueryClient();
  const scans = useQuery({ queryKey: SAVED_SCANS_KEY, queryFn: () => scanner.list() });
  const [toDelete, setToDelete] = useState<SavedScan | null>(null);
  // Back from Google's scanner or another app: a scan may have arrived meanwhile.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible")
        void qc.invalidateQueries({ queryKey: SAVED_SCANS_KEY });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [qc]);
  const list = (scans.data ?? []).filter((s) => !adding.has(s.id));
  if (list.length === 0) return null;
  return (
    <section className="saved-scans" aria-labelledby="saved-scans-title">
      <h2 id="saved-scans-title" className="k-section-title">
        Saved scans
      </h2>
      <ul className="saved-scans-list">
        {list.map((s) => (
          <li key={s.id} className="saved-scans-item">
            <span>
              {pagesLabel(s.pages)},{" "}
              {new Date(s.created).toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
              })}
            </span>
            <span className="row">
              <Button size="sm" disabled={!canFinish} onClick={() => onFinish(s)}>
                Finish
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setToDelete(s)}>
                Delete
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {waits ? (
        <p className="k-hint" role="note" style={{ margin: 0 }}>
          {waits}
        </p>
      ) : null}
      <Dialog
        open={toDelete !== null}
        onOpenChange={(o) => {
          if (!o) setToDelete(null);
        }}
        alert
        title="Delete this scan?"
        description="Its pages are removed from your phone."
      >
        <div className="k-dialog-actions">
          <Button variant="ghost" data-dialog-cancel="" onClick={() => setToDelete(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const s = toDelete;
              setToDelete(null);
              if (s)
                void scanner
                  .discard(s.id)
                  .catch((e: unknown) => console.warn("Could not delete the scan:", e))
                  .then(() => qc.invalidateQueries({ queryKey: SAVED_SCANS_KEY }));
            }}
          >
            Delete
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
