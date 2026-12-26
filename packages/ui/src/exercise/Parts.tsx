import { createContext, type ReactNode, useContext, useState } from "react";

/**
 * How a lesson's frame draws its exercises: the question on the sheet and the answers under its
 * line, in the computer's layout or in the phone's. Null outside such a frame.
 */
export type LessonParts = "computer" | "phone";
export const LessonPartsContext = createContext<LessonParts | null>(null);

/**
 * How this exercise is drawn. It keeps that until the next one, also when the window becomes a
 * phone's: moving the parts would take away what is typed or matched. CSS draws both in both.
 * Each exercise needs its own `key` for that.
 */
export function useParts(): LessonParts | null {
  const now = useContext(LessonPartsContext);
  return useState(now)[0];
}

/**
 * An exercise's two parts, inside its `.ex-card`. In a lesson the task and the
 * question stand on the sheet and the answers under the line. Outside a lesson's frame they follow
 * each other with nothing around them.
 */
export function Parts({
  parts,
  ask,
  question,
  answers,
}: {
  /** `useParts()`. */
  parts: LessonParts | null;
  /** The task, with "Missed earlier" over it. */
  ask: ReactNode;
  question?: ReactNode;
  answers: ReactNode;
}) {
  if (!parts)
    return (
      <>
        {ask}
        {question}
        {answers}
      </>
    );
  return (
    <>
      <div className="ex-q">
        {ask}
        {question ? <div className="ex-q-main">{question}</div> : null}
      </div>
      <div className="ex-a">{answers}</div>
    </>
  );
}
