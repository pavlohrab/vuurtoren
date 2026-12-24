import { useRouter } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { opensAtOwnPlace } from "../../shell/openAtTop.js";
import type { SettingsFold } from "./places.js";

/** The fold that the address opens (`?fold=advanced`), or null. */
export const OpenFold = createContext<SettingsFold | null>(null);

/** What ends the time in which the page follows its fold: the person does something. */
const TOUCHED = ["pointerdown", "wheel", "keydown", "touchstart"] as const;
/** The parts above load for a moment and push the fold down. */
const SETTLES_MS = 1500;

/**
 * The page opens at `el` and follows it while the parts above load. Gives what ends that; the
 * person's first touch does too.
 */
export function keepInView(el: HTMLElement, block: "start" | "center"): (() => void) | undefined {
  opensAtOwnPlace();
  const show = () => el.scrollIntoView?.({ block });
  show();
  const page = el.closest(".settings-panel");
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
}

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
  // A link to the address that is open already changes nothing in it, but the router loads it.
  const router = useRouter();
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    if (!named) return;
    return router.subscribe("onBeforeLoad", (e) => {
      // Only that link: one that leaves the page must not scroll it first.
      if (!e.hrefChanged) setVisit((n) => n + 1);
    });
  }, [named, router]);
  useLayoutEffect(() => {
    const fold = ref.current;
    if (!named || !fold) return;
    fold.open = true;
    return keepInView(fold, "start");
  }, [named, visit]);
  // After the page's title, which takes the focus when the page opens.
  useEffect(() => {
    if (named) ref.current?.querySelector("summary")?.focus({ preventScroll: true });
  }, [named, visit]);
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
