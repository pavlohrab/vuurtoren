import { useMutation } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Sheet, Spinner } from "@app/ui";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";

const pct = (v: number | null) => (v === null ? "not scored" : `${(v * 100).toFixed(1)}%`);

/**
 * "Simplify this part" (started from the reader's "…" menu): a rewrite shown under the original,
 * re-scored. The text is untouched. It runs once when shown.
 */
export function SimplifyPage({ text, onClose }: { text: string; onClose: () => void }) {
  const services = useServices();
  const simplify = useMutation({ mutationFn: () => services.aiSimplify(text) });
  const started = useRef(false);
  const { mutate } = simplify;
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    mutate();
  }, [mutate]);
  return (
    <section className="stack reader-simplify" aria-label="Simplify this part">
      <div className="row">
        {simplify.isPending ? <Spinner label="Simplifying" /> : null}
        <span className="k-hint">
          {simplify.isPending ? "Simplifying this part…" : "Simplified part"}
        </span>
        <span style={{ flex: 1 }} />
        {simplify.isError ? (
          <Button variant="ghost" onClick={() => simplify.mutate()}>
            Try again
          </Button>
        ) : null}
        <Button variant="ghost" onClick={onClose}>
          Hide
        </Button>
      </div>
      {simplify.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(simplify.error)}
        </p>
      ) : null}
      {simplify.data ? (
        <div role="region" aria-label="Simplified part">
          <p className="k-hint" style={{ margin: "0 0 8px" }}>
            Words you know: {pct(simplify.data.before)} in the original, {pct(simplify.data.after)}{" "}
            in the simplified version.
          </p>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 16,
            }}
          >
            <div>
              <h3 className="reader-ai-h">Original</h3>
              <p lang="nl" className="reader-ai-text">
                {text}
              </p>
            </div>
            <div>
              <h3 className="reader-ai-h">Simplified</h3>
              <p lang="nl" className="reader-ai-text">
                {simplify.data.simplified}
              </p>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

const TITLE = "Simplify this part";

/** Over the page, not in its flow: a sheet on a phone, a panel at the right on a computer. */
export function SimplifyOver({
  open,
  text,
  onClose,
}: {
  open: boolean;
  text: string;
  onClose: () => void;
}) {
  const [computer] = useState(() => globalThis.matchMedia?.("(min-width: 1100px)").matches);
  if (computer) return open ? <SimplifyPanel text={text} onClose={onClose} /> : null;
  return (
    <Sheet kind="drag" open={open} onOpenChange={(o) => (o ? undefined : onClose())} title={TITLE}>
      <SimplifyPage text={text} onClose={onClose} />
    </Sheet>
  );
}

/** The text beside it stays live, so it takes no focus by itself. */
function SimplifyPanel({ text, onClose }: { text: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  /** Where the focus was before it came in here. */
  const from = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el?.contains(document.activeElement)) from.current?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      ref={ref}
      className="simplify-over"
      data-look="0.5"
      role="dialog"
      aria-label={TITLE}
      onFocus={(e) => {
        const before = e.relatedTarget;
        if (before instanceof HTMLElement && !e.currentTarget.contains(before))
          from.current = before;
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <h2 className="simplify-title">{TITLE}</h2>
      <SimplifyPage text={text} onClose={onClose} />
    </div>
  );
}
