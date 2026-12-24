/** Last week's postcard again: a link, and the card over the page. */
import { mondayFirst, studyDayStart } from "@app/core";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Sheet } from "@app/ui";
import { useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import { addDays } from "../../services/todayDays.js";
import { Postcard } from "../today/Postcard.js";
import { useDays } from "./reads.js";
import "./sections.css";

/** The study day on which last week began. */
function lastMonday(now: number): number {
  const today = studyDayStart(now);
  return addDays(today, -mondayFirst(new Date(today).getDay()) - 7);
}

export function PostcardSheet() {
  const services = useServices();
  const { movement } = useFeel();
  const [monday] = useState(() => lastMonday(Date.now()));
  // A query of its own: opening it here says nothing about the one on Today.
  const card = useQuery({
    queryKey: ["progressPostcard", monday],
    queryFn: () => services.weekPostcard(monday),
  });
  const days = useDays();
  const [open, setOpen] = useState(false);
  // While it is asked, the link's room is kept.
  if (card.isPending)
    return (
      <span className="k-link k-link--sm ps-pc ps-none" aria-hidden="true">
        Last week's postcard
      </span>
    );
  if (!card.data) return null;
  return (
    <>
      <button
        type="button"
        className="k-link k-link--sm ps-pc"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Last week's postcard <ArrowRight size={14} aria-hidden />
      </button>
      <Sheet
        kind="menu"
        ownClose
        open={open}
        onOpenChange={setOpen}
        label="Last week's postcard"
        motion={movement}
      >
        <div className="ps-card" data-look="0.5">
          <Postcard
            card={card.data}
            marks={days.data?.marks ?? {}}
            onClose={() => setOpen(false)}
          />
        </div>
      </Sheet>
    </>
  );
}
