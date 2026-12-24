import {
  createContext,
  type ReactNode,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { take } from "./focusBack.js";
import { Sheet } from "./Sheet.js";
import type { SheetPlace, SheetSize } from "./useDragSheet.js";

type Follow = (at: SheetPlace | null) => void;

/** What the card needs from the sheet around it. */
export interface CardSheet {
  /** The id of the headword, which names the sheet. */
  title: string;
  /** Opens it all the way. */
  expand(): void;
  /** Tells `f` where the sheet is, now and on each frame while it moves; the return ends it. */
  follow(f: Follow): () => void;
  /** The size it rests at or is going to. `children` get it once it rests. */
  goal(): SheetSize;
  /** Calls `f` when that changes, as the sheet starts to move; the return ends it. */
  onGoal(f: () => void): () => void;
}
export const CardSheetContext = createContext<CardSheet | null>(null);

/** In the sheet for as long as that is on the page. */
function OnGone({ then }: { then(): void }) {
  useEffect(() => then, [then]);
  return null;
}

/**
 * The card in the sheet. What changes while it rises, such as the word that has been read, is drawn
 * in small pieces between the frames.
 */
function Content({ rising, children }: { rising: boolean; children: ReactNode }) {
  const later = useDeferredValue(children);
  return rising ? later : children;
}

/**
 * The word card as a sheet on a phone (element 8): it rises to its peek, where the text stays live
 * for the next word, and goes all the way up by a drag, its handle or Word details. `children` is
 * the `WordCard`, given the size the sheet last rested at: drawing it again takes longer than a
 * frame, so that waits until the sheet is still, and one on its way out stays as it was.
 */
export function WordCardSheet({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  children(size: SheetSize): ReactNode;
}) {
  const title = useId();
  const [size, setSize] = useState<SheetSize>("peek");
  // One caught on its way out keeps its size. Opened by its owner, for a word, it is a new one.
  const [caught, setCaught] = useState(false);
  const [was, setWas] = useState(open);
  const [rested, setRested] = useState<SheetSize>("peek");
  // It comes up for a word, which may be read on the way.
  const [rising, setRising] = useState(open);
  if (open !== was) {
    setWas(open);
    if (open && !caught) {
      setSize("peek");
      setRested("peek");
      setRising(true);
    }
    setCaught(false);
  }
  const [shown, setShown] = useState(() => children);
  if (open && shown !== children) setShown(() => children);
  const card = useMemo(() => shown(rested), [shown, rested]);

  const at = useRef<SheetPlace | null>(null);
  const followers = useRef(new Set<Follow>());
  const onPlace = useCallback<Follow>((place) => {
    at.current = place;
    for (const f of followers.current) f(place);
    if (!place)
      startTransition(() => {
        setRested(goal.current);
        setRising(false);
      });
  }, []);
  const goal = useRef<SheetSize>("peek");
  const goals = useRef(new Set<() => void>());
  useLayoutEffect(() => {
    if (goal.current === size) return;
    goal.current = size;
    for (const f of goals.current) f();
    // Without movement it is there already.
    if (!at.current) setRested(size);
  }, [size]);
  const sheet = useMemo<CardSheet>(
    () => ({
      title,
      expand: () => setSize("full"),
      follow(f) {
        followers.current.add(f);
        f(at.current);
        return () => void followers.current.delete(f);
      },
      goal: () => goal.current,
      onGoal(f) {
        goals.current.add(f);
        return () => void goals.current.delete(f);
      },
    }),
    [title],
  );
  const gone = useCallback(() => {
    at.current = null;
    setSize("peek");
    setRested("peek");
  }, []);

  // At the peek the reader goes on in the page: a second word takes the focus and the card. The
  // sheet gives the focus back to what opened it, so the last one in the page is kept here.
  const last = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const kept = last.current;
    last.current = null;
    // After the sheet's own effect, which has made the page live again.
    if (!open) return void (kept && take(kept));
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof Element && !e.target.closest(".k-sheet")) last.current = e.target;
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [open]);

  return (
    <Sheet
      kind="drag"
      live="page"
      peek="min(401px, 50dvh)"
      full="calc(100dvh - 44px)"
      labelledBy={title}
      open={open}
      onOpenChange={(o) => {
        if (o) setCaught(true);
        onOpenChange(o);
      }}
      size={size}
      onSizeChange={setSize}
      onPlace={onPlace}
    >
      <CardSheetContext value={sheet}>
        <Content rising={rising}>{card}</Content>
      </CardSheetContext>
      <OnGone then={gone} />
    </Sheet>
  );
}
