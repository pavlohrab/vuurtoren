import { useEffect, useRef, useState } from "react";

/** A button and the question that takes its place: each hands the focus on to the other. */
export function useQuestion() {
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) question.current?.focus();
    else if (asked.current) button.current?.focus();
    asked.current = asking;
  }, [asking]);
  return { asking, setAsking, button, question };
}
