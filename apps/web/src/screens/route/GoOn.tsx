/** The way on to the next level, asked before it is done: the link and its dialog. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import type { StopLevel } from "@app/core";
import { Button, Dialog } from "@app/ui";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { TODAY_KEYS } from "../../todayQuery.js";

export function GoOn({
  from,
  to,
  className = "k-link k-link--sm",
  icon,
  onAsk,
  onMoved,
}: {
  from: StopLevel;
  to: StopLevel;
  className?: string;
  /** After the link's words. */
  icon?: ReactNode;
  /** The level the open question is about, so that the caller keeps the link while it is open. */
  onAsk?: (from: StopLevel | null) => void;
  /** The learner has moved on. */
  onMoved?: () => void;
}) {
  const services = useServices();
  const qc = useQueryClient();
  // The question stays the one that was opened, whatever a sync brings.
  const [asked, setAsked] = useState<{ from: StopLevel; to: StopLevel } | null>(null);
  const ask = (q: { from: StopLevel; to: StopLevel } | null) => {
    setAsked(q);
    onAsk?.(q?.from ?? null);
  };
  // Moving on can't be undone: one press, one move.
  const sent = useRef(false);
  const move = useMutation({
    mutationFn: (level: StopLevel) => services.moveOn(level),
    onSuccess: () => {
      ask(null);
      onMoved?.();
      for (const queryKey of TODAY_KEYS) void qc.invalidateQueries({ queryKey });
    },
    onError: () => {
      sent.current = false;
    },
  });
  const q = asked ?? { from, to };
  const label = `Go on to ${q.to}`;
  const moving = move.isPending || move.isSuccess;
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          move.reset();
          sent.current = false;
          ask({ from, to });
        }}
      >
        {label}
        {icon}
      </button>
      <Dialog
        alert
        look="0.5"
        open={asked !== null}
        onOpenChange={(open) => {
          if (!sent.current && !open) ask(null);
        }}
        title={`${label}?`}
        description={`Your level is then ${q.to}, and you can't undo this. Your ${q.from} goals stay on Your route, so you can still finish them.`}
      >
        {move.isError ? <p role="alert">{errorText(move.error)}</p> : null}
        <div className="k-dialog-actions">
          <Button variant="ghost" data-dialog-cancel="" disabled={moving} onClick={() => ask(null)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            aria-busy={moving || undefined}
            disabled={moving}
            onClick={() => {
              if (sent.current) return;
              sent.current = true;
              move.mutate(q.from);
            }}
          >
            {label}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
