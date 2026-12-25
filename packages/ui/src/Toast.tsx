import * as RToast from "@radix-ui/react-toast";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flipFrom, MOTION } from "./motion.js";

/** A button on the toast, such as Undo. */
export interface ToastAction {
  label: string;
  onAct: () => void;
}

interface ToastItem {
  id: number;
  /** False once closed: the toast stays until its exit animation ends. */
  open: boolean;
  title: string;
  description?: string;
  action?: ToastAction;
}

/** Shows a toast; what it returns takes that toast back. */
type PushToast = (title: string, description?: string, action?: ToastAction) => () => void;

const ToastContext = createContext<PushToast | null>(null);

/** Returns a function that shows a quiet toast (bottom-left). Needs a ToastProvider ancestor. */
export function useToast(): PushToast {
  const push = useContext(ToastContext);
  if (!push) throw new Error("useToast must be used inside <ToastProvider>");
  return push;
}

let nextId = 1;

/** How far a running FLIP move has the element shifted now (its computed `translate`), in px. */
function movedBy(el: Element): [number, number] {
  const t = getComputedStyle(el).translate;
  if (!t || t === "none") return [0, 0];
  const [x = "0", y = "0"] = t.split(/\s+/);
  return [parseFloat(x) || 0, parseFloat(y) || 0];
}

/** Provides toasts to the tree and renders the viewport. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const drop = useCallback((id: number) => setItems((cur) => cur.filter((x) => x.id !== id)), []);
  // The timers that take closed toasts away, cleared when the provider goes, so none fires on
  // a page that is gone.
  const drops = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = drops.current;
    return () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    };
  }, []);
  const close = useCallback(
    (id: number) => {
      setItems((cur) => cur.map((x) => (x.id === id ? { ...x, open: false } : x)));
      const timer = setTimeout(() => {
        drops.current.delete(timer);
        drop(id);
      }, MOTION.slow + 200);
      drops.current.add(timer);
    },
    [drop],
  );
  const push = useCallback<PushToast>(
    (title, description, action) => {
      const item: ToastItem = { id: nextId++, open: true, title };
      if (description) item.description = description;
      if (action) item.action = action;
      setItems((cur) => [...cur, item]);
      return () => close(item.id);
    },
    [close],
  );

  // The stack moves by FLIP: a toast that arrives or leaves moves the others, from where they
  // are drawn now (an earlier move included). It animates `translate`, so a swipe's `transform`
  // is never overwritten. It runs only when the toasts change, and a toast whose place did not
  // change keeps the move it has.
  const viewport = useRef<HTMLOListElement>(null);
  const boxes = useRef(new Map<string, DOMRect>());
  const moves = useRef(new WeakMap<Element, Animation>());
  useLayoutEffect(() => {
    const next = new Map<string, DOMRect>();
    for (const el of viewport.current?.querySelectorAll<HTMLElement>(".k-toast[data-toast-id]") ??
      []) {
      const id = el.dataset["toastId"]!;
      const drawn = el.getBoundingClientRect();
      // Its place without the move running on it.
      const [tx, ty] = movedBy(el);
      const box = new DOMRect(drawn.x - tx, drawn.y - ty, drawn.width, drawn.height);
      next.set(id, box);
      const was = boxes.current.get(id);
      if (!was || (Math.abs(was.x - box.x) < 0.5 && Math.abs(was.y - box.y) < 0.5)) continue;
      moves.current.get(el)?.cancel();
      const from = new DOMRect(was.x + tx, was.y + ty, was.width, was.height);
      const move = flipFrom(el, from, { property: "translate" });
      if (move) moves.current.set(el, move);
    }
    boxes.current = next;
  }, [items]);

  return (
    <ToastContext.Provider value={push}>
      <RToast.Provider duration={4000} swipeDirection="down">
        {children}
        {items.map((t) => (
          <RToast.Root
            key={t.id}
            className="k-toast"
            data-toast-id={t.id}
            data-rm-fade=""
            // Radix opens its list to presses one step after the toast is drawn.
            style={{ pointerEvents: "auto" }}
            // Kept in the page while it leaves; its exit's end takes it away (a timer too, in
            // case no animation runs).
            forceMount
            open={t.open}
            // A toast with a button or a long text stays longer, so there is time to press or read it.
            {...(t.action || t.title.length + (t.description?.length ?? 0) > 100
              ? { duration: 7000 }
              : {})}
            onOpenChange={(open) => {
              if (!open) close(t.id);
            }}
            onAnimationEnd={(e) => {
              if (!t.open && e.target === e.currentTarget) drop(t.id);
            }}
          >
            <RToast.Title className="k-toast-title">{t.title}</RToast.Title>
            {t.description ? (
              <RToast.Description className="k-toast-desc">{t.description}</RToast.Description>
            ) : null}
            {t.action ? (
              <RToast.Action altText={t.action.label} asChild>
                <button type="button" className="k-toast-action" onClick={t.action.onAct}>
                  {t.action.label}
                </button>
              </RToast.Action>
            ) : null}
          </RToast.Root>
        ))}
        <RToast.Viewport ref={viewport} className="k-toast-viewport" label="Notifications" />
      </RToast.Provider>
    </ToastContext.Provider>
  );
}
