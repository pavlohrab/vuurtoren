/** Every word of the level is started: the way on to the next one, asked before it is done. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { STOPS, type StopLevel } from "@app/core";
import { Button, Dialog } from "@app/ui";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import type { RouteView } from "../../services/types.js";
import { TODAY_KEYS } from "../../todayQuery.js";
import { useRoute } from "./useRoute.js";
import "./coast.css";

/** The learner's level when its word list is used up, else null. */
export function levelUsedUp(route: RouteView): StopLevel | null {
  return route.listUsedUp ? route.state.place : null;
}

export function NextLevel() {
  const services = useServices();
  const qc = useQueryClient();
  const { data } = useRoute();
  const [asking, setAsking] = useState<StopLevel | null>(null);
  // Moving on can't be undone: one press, one move.
  const sent = useRef(false);
  const move = useMutation({
    mutationFn: (from: StopLevel) => services.moveOn(from),
    onSuccess: () => {
      setAsking(null);
      for (const queryKey of TODAY_KEYS) void qc.invalidateQueries({ queryKey });
    },
    onError: () => {
      sent.current = false;
    },
  });
  // The question stays the one that was opened, whatever a sync brings.
  const level = asking ?? (data ? levelUsedUp(data) : null);
  const next = level && STOPS[STOPS.indexOf(level) + 1];
  if (!data || !level || !next) return null;
  const label = `Go on to ${next}`;
  const moving = move.isPending || move.isSuccess;
  return (
    <>
      <p className="co-next">
        {data.current.words ? <span>You have started every {level} word.</span> : null}{" "}
        <button
          type="button"
          className="co-go"
          onClick={() => {
            move.reset();
            sent.current = false;
            setAsking(level);
          }}
        >
          {label}
        </button>
      </p>
      <Dialog
        alert
        look="0.5"
        open={asking !== null}
        onOpenChange={(open) => {
          if (!sent.current && !open) setAsking(null);
        }}
        title={`${label}?`}
        description={`Your level is then ${next}, and you can't undo this. Your ${level} goals stay on Your route, so you can still finish them.`}
      >
        {move.isError ? <p role="alert">{errorText(move.error)}</p> : null}
        <div className="k-dialog-actions">
          <Button
            variant="ghost"
            data-dialog-cancel=""
            disabled={moving}
            onClick={() => setAsking(null)}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            aria-busy={moving || undefined}
            disabled={moving}
            onClick={() => {
              if (sent.current) return;
              sent.current = true;
              move.mutate(level);
            }}
          >
            {label}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
