import * as RDialog from "@radix-ui/react-dialog";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useFocusBack } from "./focusBack.js";
import { motionAttr, useMotion } from "./motion.js";
import { makeInert, tabFrom, tabStops } from "./sheetFocus.js";
import { type SheetPlace, type SheetSize, useDragSheet } from "./useDragSheet.js";

export interface SheetProps {
  /** `"menu"`: a short list of choices. `"drag"`: a card with a handle that follows the finger. */
  kind: "menu" | "drag";
  open: boolean;
  /**
   * Also called with `true`: a drag sheet caught on its way out asks to be open again. A caller
   * that keeps it closed gets it closed once the finger lets go.
   */
  onOpenChange(open: boolean): void;
  /** Its accessible name; without one the title names it. */
  label?: string;
  labelledBy?: string;
  /** What it acts on, over the content; a Dutch title in an element with `lang="nl"`. */
  title?: ReactNode;
  /** A drag sheet's lower rest, a CSS length such as `min(401px, 50dvh)`. */
  peek?: string;
  /**
   * The most it is tall at full, a CSS length; 78% of the screen without it. Longer content
   * scrolls inside.
   */
  full?: string;
  /** Where a drag sheet with a peek rests; without it the sheet keeps its own, from the peek. */
  size?: SheetSize;
  onSizeChange?(size: SheetSize): void;
  /**
   * A drag sheet tells each place it is drawn at while it moves, and null at rest, so that parts of
   * its content can keep their own place (the word card's foot). It is called on every frame.
   */
  onPlace?(at: SheetPlace | null): void;
  /** It ends at the tab bar's top edge and not at the screen's. */
  aboveTabBar?: boolean;
  /** The screen's own Movement setting; off moves as under reduced motion. */
  motion?: boolean;
  /**
   * What stays live under it. `"none"`: nothing. `"tabs"`: the tab bar, which the caller leaves
   * out of `inertParts` (More). `"page"`: everything at the peek and nothing at full (the word
   * card); such a sheet brings its own Close button.
   */
  live?: "none" | "tabs" | "page";
  /** Its content has a Close button for all, so the sheet adds none for a screen reader. */
  ownClose?: boolean;
  /** What is inert while it is modal; by default all of the page. */
  inertParts?: () => Element[];
  children: ReactNode;
}

/** How far a menu sheet and its scrim are on their way, read before the turn round. */
type Turn = { sheet: string; scrim: string } | null;
function readTurn(sheet: HTMLElement | null, scrim: HTMLElement | null): Turn {
  if (!sheet || !scrim || typeof DOMMatrix !== "function") return null;
  const y = new DOMMatrix(getComputedStyle(sheet).transform).m42;
  return { sheet: `${y}px`, scrim: getComputedStyle(scrim).opacity };
}
/** The event Radix sends its layers when one of them comes or goes. */
const LAYERS_CHANGED = "dismissableLayer.update";

const from = (v: string | undefined) =>
  (v === undefined ? {} : { "--sheet-from": v }) as CSSProperties;

/**
 * A sheet from the bottom edge (elements 7 and 8). Radix gives the dialog's role, name, layer and
 * Esc. The sheet itself does the rest of what a modal dialog does, because the tab bar stays live
 * under More and the text under the word card's peek: the scrim, `inert` and the focus.
 *
 * It is at most 78% of the screen tall. The word card asks for the mock's height instead, up to
 * 44 px under the screen's top: `full="calc(100dvh - 44px)"`, with content that fills it.
 *
 * It is as wide as the window, also on a computer, and it is drawn for a phone only.
 *
 * Two limits. Over an open modal Radix Dialog a sheet must be rendered inside that dialog, or a
 * tap in the sheet closes the dialog. And with a second sheet open over it, a modal sheet still
 * takes a Tab pressed while nothing has the focus, and that Tab does nothing.
 */
export function Sheet(p: SheetProps) {
  const { kind, open, live = "none", title, label, labelledBy, aboveTabBar } = p;
  const drag = kind === "drag";
  const hasPeek = drag && p.peek !== undefined;
  const moves = useMotion(p.motion);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [scrim, setScrim] = useState<HTMLElement | null>(null);
  const [body, setBody] = useState<HTMLElement | null>(null);

  const [ownSize, setOwnSize] = useState<SheetSize>("peek");
  const at: SheetSize = hasPeek ? (p.size ?? ownSize) : "full";
  const setSize = (s: SheetSize) => {
    setOwnSize(s);
    p.onSizeChange?.(s);
  };

  const giveBack = useFocusBack(open);
  // As it opens: how far a sheet on its way out had come.
  const [was, setWas] = useState(false);
  const [mounted, setMounted] = useState(open);
  const [turn, setTurn] = useState<Turn>(null);
  if (open !== was) {
    setWas(open);
    if (!drag) setTurn(readTurn(el, scrim));
    if (open) setMounted(true);
  }

  const close = () => p.onOpenChange(false);
  /** Off the page. The next opening starts from the peek; one that is caught keeps its size. */
  const gone = () => {
    setMounted(false);
    setOwnSize("peek");
  };
  const sheet = useDragSheet({
    el: drag ? el : null,
    scrim,
    body,
    open,
    peek: hasPeek,
    at,
    pageLive: live === "page",
    moves,
    onSize: setSize,
    onClose: close,
    onReopen: () => p.onOpenChange(true),
    onGone: gone,
    onPlace: p.onPlace,
  });

  const modal = open && (live !== "page" || (sheet.pastHalf ?? at === "full"));
  const parts = useRef(p.inertParts);
  useLayoutEffect(() => {
    parts.current = p.inertParts;
  });
  const lift = useRef<(() => void) | null>(null);
  const free = () => {
    lift.current?.();
    lift.current = null;
  };
  useLayoutEffect(() => free, [el]);
  useLayoutEffect(() => {
    if (!el || !scrim) return;
    const settle = () => {
      if (!modal) return free();
      if (lift.current) return;
      const all = parts.current?.() ?? [...document.body.children];
      // The tour stands over the sheet it explains.
      const under = (n: Element) =>
        n !== scrim && !n.contains(el) && !n.matches("[data-over-sheets]");
      lift.current = makeInert(all.filter(under));
    };
    // The page was live and may still have the focus.
    if (modal && live === "page" && !el.contains(document.activeElement))
      el.focus({ preventScroll: true });
    // The browser works out the style of the whole page again for it, which is a skipped frame in
    // a long text. Under a finger the page gets no press anyway, so it waits until the card rests.
    if (open && live === "page") return sheet.afterDrag(settle);
    settle();
    return;
  }, [modal, open, el, scrim, live]);

  useEffect(() => {
    if (!open || !el) return;
    const onKey = (e: KeyboardEvent) =>
      tabFrom(e, el, { modal: modal && live !== "tabs", tabs: live === "tabs" });
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, el, modal, live]);

  // Radix counts a sheet on its way out as the top layer, so Escape would stop at it. The window
  // hears the key before Radix does: the sheet goes off the page there and the layer under it
  // starts to listen, and then the same key reaches that layer.
  useLayoutEffect(() => {
    if (open || !el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      flushSync(gone);
      // Radix tells its layers by itself too, but React may draw that only after this key.
      flushSync(() => void document.dispatchEvent(new CustomEvent(LAYERS_CHANGED)));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, el]);

  const takeFocus = () => {
    const first = drag || !body ? undefined : tabStops(body)[0];
    (first ?? el)?.focus({ preventScroll: true });
  };
  // After the page is live again (above): an inert element takes no focus. One that turns round
  // on its way out takes it again, since Radix gives it only to one that is new on the page.
  useLayoutEffect(() => {
    if (!el) return;
    if (!open) giveBack(el);
    else if (!el.contains(document.activeElement)) takeFocus();
  }, [open]);

  const state = open ? "open" : "closed";
  const shared = {
    "data-state": state,
    "data-live": live,
    "data-rm-fade": "",
    ...motionAttr(moves),
  };
  const handleName = !hasPeek ? "Close" : at === "full" ? "Show less" : "Show more";
  const names = labelledBy
    ? { "aria-labelledby": labelledBy }
    : label
      ? { "aria-label": label, "aria-labelledby": undefined }
      : {};

  // On its way out a menu sheet lets every tap through. A drag sheet can still be caught, so only
  // what is in it is inert, and a press lands on the sheet itself.
  const still = drag ? { inert: !open } : {};

  if (!mounted) return null;
  return (
    <RDialog.Root modal={false} open={open} onOpenChange={(o) => (o ? undefined : close())}>
      <RDialog.Portal {...(drag ? { forceMount: true } : {})}>
        <div
          {...shared}
          ref={setScrim}
          className={drag ? "k-sheet-scrim" : "k-sheet-scrim k-sheet-scrim--menu"}
          aria-hidden="true"
          style={from(turn?.scrim)}
          onClick={close}
        />
        <RDialog.Content
          {...shared}
          {...names}
          {...(drag ? sheet.handlers : {})}
          ref={setEl}
          className={drag ? "k-sheet" : "k-sheet k-sheet--menu"}
          aria-describedby={undefined}
          aria-modal={modal && live !== "tabs" ? true : undefined}
          inert={!drag && !open}
          aria-hidden={open ? undefined : true}
          data-size={at}
          data-above={aboveTabBar ? "" : undefined}
          style={{
            ...from(turn?.sheet),
            ...(hasPeek ? ({ "--sheet-peek": p.peek } as CSSProperties) : {}),
            ...(p.full ? ({ "--sheet-full": p.full } as CSSProperties) : {}),
          }}
          // A press or the focus outside never closes it: the scrim does, and a live page is live.
          onInteractOutside={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            takeFocus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            giveBack(el);
          }}
        >
          {drag ? (
            <div {...still} className="k-sheet-strip">
              <button
                type="button"
                className="k-sheet-handle"
                aria-label={handleName}
                {...(p.ownClose && !hasPeek ? { "aria-hidden": true, tabIndex: -1 } : {})}
                onClick={() => (hasPeek ? setSize(at === "full" ? "peek" : "full") : close())}
              />
            </div>
          ) : null}
          {title ? (
            <RDialog.Title {...still} className="k-sheet-title">
              {title}
            </RDialog.Title>
          ) : null}
          <div {...still} ref={setBody} className="k-sheet-body">
            {p.children}
          </div>
          {(drag && !hasPeek) || live === "page" || p.ownClose ? null : (
            <button
              {...still}
              type="button"
              className="k-sheet-close"
              tabIndex={-1}
              onClick={close}
            >
              Close
            </button>
          )}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
