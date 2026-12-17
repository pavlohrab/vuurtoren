import * as RToast from "@radix-ui/react-toast";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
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

type PushToast = (title: string, description?: string, action?: ToastAction) => void;

const ToastContext = createContext<PushToast | null>(null);

/** Returns a function that shows a quiet toast (bottom-left). Needs a ToastProvider ancestor. */
export function useToast(): PushToast {
  const push = useContext(ToastContext);
  if (!push) throw new Error("useToast must be used inside <ToastProvider>");
  return push;
}

let nextId = 1;

/** Provides toasts to the tree and renders the viewport. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback<PushToast>((title, description, action) => {
    const item: ToastItem = { id: nextId++, open: true, title };
    if (description) item.description = description;
    if (action) item.action = action;
    setItems((cur) => [...cur, item]);
  }, []);
  const close = (id: number) =>
    setItems((cur) => cur.map((x) => (x.id === id ? { ...x, open: false } : x)));
  const drop = (id: number) => setItems((cur) => cur.filter((x) => x.id !== id));

  // The stack moves by FLIP: a toast that arrives or leaves moves the others, from where they
  // are drawn now (an earlier move included). It animates `translate`, so a swipe's `transform`
  // is never overwritten.
  const viewport = useRef<HTMLOListElement>(null);
  const boxes = useRef(new Map<string, DOMRect>());
  const moves = useRef(new WeakMap<Element, Animation>());
  useLayoutEffect(() => {
    const next = new Map<string, DOMRect>();
    for (const el of viewport.current?.querySelectorAll<HTMLElement>(".k-toast[data-toast-id]") ??
      []) {
      const id = el.dataset["toastId"]!;
      const drawn = el.getBoundingClientRect();
      moves.current.get(el)?.cancel();
      const box = el.getBoundingClientRect();
      next.set(id, box);
      const was = boxes.current.get(id);
      if (!was) continue;
      const from = new DOMRect(
        was.x + drawn.x - box.x,
        was.y + drawn.y - box.y,
        was.width,
        was.height,
      );
      const move = flipFrom(el, from, { property: "translate" });
      if (move) moves.current.set(el, move);
    }
    boxes.current = next;
  });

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
            // Kept in the page while it leaves; its exit's end takes it away (a timer too, in
            // case no animation runs).
            forceMount
            open={t.open}
            // A toast with a button stays a little longer, so there is time to press it.
            {...(t.action ? { duration: 7000 } : {})}
            onOpenChange={(open) => {
              if (open) return;
              close(t.id);
              setTimeout(() => drop(t.id), MOTION.slow + 200);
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
