import { createContext, type ReactNode, useContext, useState } from "react";

/** True in a lesson's frame on a computer: the question has the sheet, the answers stand under its line. */
export const LessonPartsContext = createContext(false);

/**
 * How this exercise is drawn. It keeps that until the next one, also when the window becomes a
 * phone's: moving the parts would take away what is typed or matched. CSS draws both in both.
 * Each exercise needs its own `key` for that.
 */
export function useParts(): boolean {
  const now = useContext(LessonPartsContext);
  return useState(now)[0];
}

/**
 * An exercise's two parts, inside its `.ex-card`. In a lesson on a computer the task and the
 * question stand on the sheet and the answers under the line. Anywhere else they follow each
 * other with nothing around them.
 */
export function Parts({
  two,
  ask,
  question,
  answers,
}: {
  /** `useParts()`. */
  two: boolean;
  /** The task, with "Missed earlier" over it. */
  ask: ReactNode;
  question?: ReactNode;
  answers: ReactNode;
}) {
  if (!two)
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
        <div className="ex-q-main">{question}</div>
      </div>
      <div className="ex-a">{answers}</div>
    </>
  );
}
