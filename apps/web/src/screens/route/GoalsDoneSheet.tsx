/** Says once for each level that its three goals are done, over Today or Your route. */
import { STOPS, type StopGoals } from "@app/core";
import { Button, Dialog, Sheet } from "@app/ui";
import { Check, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import type { RouteView } from "../../services/types.js";
import { usePageFree } from "../../shell/backStack.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { goalsOf } from "../../shell/routeGoals.js";
import { GoOn } from "./GoOn.js";
import { goalsDoneIn } from "./goalsDone.js";
import "./goalsDone.css";

const n = (count: number) => count.toLocaleString("en-US");

/** `ready`: the page under it has loaded. */
export function GoalsDoneSheet({ route, ready }: { route: RouteView | undefined; ready: boolean }) {
  const services = useServices();
  const { movement } = useFeel();
  const computer = useIsComputer(false);
  const id = useId();
  const [goals, setGoals] = useState<StopGoals | null>(null);
  const [closed, setClosed] = useState(true);
  const [asking, setAsking] = useState(false);
  // Moved on by a sync, it has nothing to say any more; a question that is open stays.
  const open = !closed && (asking || route?.state.place === goals?.stop);

  const { shown } = goalsDoneIn(services);
  // One at a start: a learner who knows a lot does not go through a row of them.
  const due = ready && !open && route?.sheet && shown.size === 0 ? route.current : null;
  const free = usePageFree(due !== null);
  useEffect(() => {
    if (!due || !free) return;
    let gone = false;
    void services.sheetDue(due.stop).then(
      (yes) => {
        if (gone || !yes) return;
        shown.add(due.stop);
        setGoals(due);
        setClosed(false);
      },
      // Not known now: it comes on a later visit.
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [due, free, services, shown]);
  const stop = open ? goals?.stop : undefined;
  useEffect(() => {
    // Not written down, it shows once more after a restart.
    if (stop) void services.sheetSeen(stop).catch(() => undefined);
  }, [stop, services]);

  if (!goals) return null;
  const next = STOPS[STOPS.indexOf(goals.stop) + 1];
  const title = next
    ? `The three goals are done, and ${next} is open to you.`
    : `You reached ${goals.stop}.`;
  const close = () => setClosed(true);
  const body = (
    <>
      <Button variant="ghost" icon className="gd-x" aria-label="Close" onClick={close}>
        <X size={18} aria-hidden />
      </Button>
      <ul className="gd-goals">
        {goalsOf(goals).map((g) => (
          <li key={g.key}>
            <Check size={18} aria-hidden />
            <span>
              {g.name}
              <small>{`${n(g.have)} of ${n(g.need)}${g.unit}`}</small>
            </span>
          </li>
        ))}
      </ul>
      {next ? (
        <GoOn
          from={goals.stop}
          to={next}
          className="k-btn k-btn--primary k-btn--lg gd-go"
          onAsk={(from) => setAsking(from !== null)}
          onMoved={close}
        />
      ) : null}
    </>
  );
  const onOpenChange = (to: boolean) => {
    if (!to) close();
  };
  if (computer)
    return (
      <Dialog open={open} onOpenChange={onOpenChange} title={title} look="0.5">
        <div className="gd gd--dialog">{body}</div>
      </Dialog>
    );
  return (
    <Sheet
      kind="drag"
      ownClose
      open={open}
      onOpenChange={onOpenChange}
      labelledBy={id}
      motion={movement}
    >
      <div className="gd" data-look="0.5">
        <h2 className="gd-title" id={id}>
          {title}
        </h2>
        {body}
      </div>
    </Sheet>
  );
}
