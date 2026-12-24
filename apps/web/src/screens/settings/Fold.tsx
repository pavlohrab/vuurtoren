import { ChevronRight } from "lucide-react";
import { createContext, type ReactNode, useContext, useLayoutEffect, useRef } from "react";
import type { SettingsFold } from "./places.js";

/** The fold that the address opens (`?fold=advanced`), or null. */
export const OpenFold = createContext<SettingsFold | null>(null);

/** What ends the time in which the page follows its fold: the person does something. */
const TOUCHED = ["pointerdown", "wheel", "keydown", "touchstart"] as const;
/** The parts above load for a moment and push the fold down. */
const SETTLES_MS = 1500;

/** Settings that few people need, folded away. An address that names the fold opens it. */
export function Fold({
  id,
  label,
  hint,
  onOpen,
  children,
}: {
  id: SettingsFold;
  label: string;
  hint?: string;
  /** For parts that are made only once the fold has been opened. */
  onOpen?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const named = useContext(OpenFold) === id;
  useLayoutEffect(() => {
    const fold = ref.current;
    if (!named || !fold) return;
    fold.open = true;
    const show = () => fold.scrollIntoView?.({ block: "start" });
    show();
    const page = fold.closest(".settings-panel");
    if (!page || typeof ResizeObserver === "undefined") return;
    const grows = new ResizeObserver(show);
    grows.observe(page);
    const stop = () => {
      grows.disconnect();
      clearTimeout(timer);
      for (const e of TOUCHED) window.removeEventListener(e, stop);
    };
    const timer = setTimeout(stop, SETTLES_MS);
    for (const e of TOUCHED) window.addEventListener(e, stop, { passive: true });
    return stop;
  }, [named]);
  return (
    <details
      ref={ref}
      className="k-disclosure settings-fold"
      onToggle={(e) => (e.currentTarget.open ? onOpen?.() : undefined)}
    >
      <summary>
        <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
        {label}
        {hint ? <span className="k-disclosure-hint">{hint}</span> : null}
      </summary>
      <div className="k-disclosure-body">{children}</div>
    </details>
  );
}
