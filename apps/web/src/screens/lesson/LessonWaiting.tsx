/**
 * A lesson that is being made: its own empty frame, so that only the exercise is still to come.
 * It says that it prepares when that takes longer than a moment.
 */
import { useContext, useEffect, useState } from "react";
import { ComputerFrameContext, LessonFrame, LessonLine } from "@app/ui";
import { useNoMenus } from "../../shell/pages.js";
import { useSheetBars } from "../../theme.js";

/** Under this a lesson comes without a word about it (ms). */
const LONG = 400;

export function LessonWaiting({ title, onLeave }: { title: string; onLeave: () => void }) {
  useNoMenus();
  useSheetBars(!useContext(ComputerFrameContext));
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), LONG);
    return () => clearTimeout(timer);
  }, []);
  return (
    <LessonFrame
      parts
      label={title}
      onLeave={onLeave}
      top={
        <>
          <h1 className="k-sr">{title}</h1>
          <LessonLine
            close="Close the lesson"
            onClose={onLeave}
            bar="This lesson"
            share={0}
            barText="Preparing…"
            moves={false}
          />
        </>
      }
    >
      <p className="k-hint" role="status">
        {long ? "Preparing…" : ""}
      </p>
    </LessonFrame>
  );
}
