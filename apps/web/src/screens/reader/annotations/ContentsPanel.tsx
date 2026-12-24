/**
 * The Contents panel: a column on the left on a computer, a sheet on a phone. Search on top (when
 * there is one), then the tabs, which take the arrow keys. Closed, it is hidden and out of reach.
 * Opening it puts the focus on the row where the reader is, or on the search field when asked;
 * Escape closes it from anywhere (a filled search field is emptied first), and closing gives the
 * focus back. On a phone the sheet is a modal dialog: what is behind it is inert.
 */
import { Button, Tabs } from "@app/ui";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStableHandler } from "../../../useStableHandler.js";

/** Stays reachable behind the modal sheet: the toasts (Undo after a removal). */
const KEEP = ".k-toast-viewport";

/**
 * Everything on the page but `panel` (and the toasts): each sibling of the panel and of its
 * ancestors, so the focus cannot leave a modal sheet.
 */
function around(panel: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  const add = (el: Element) => {
    if (!(el instanceof HTMLElement) || el.matches(KEEP) || el.tagName === "SCRIPT") return;
    if (el.querySelector(KEEP)) [...el.children].forEach(add);
    else out.push(el);
  };
  for (let n: HTMLElement = panel; n.parentElement && n !== document.body; n = n.parentElement)
    for (const sib of n.parentElement.children) if (sib !== n) add(sib);
  return out;
}

/** What Tab stops on in the panel. */
const FOCUSABLE = 'button:not([disabled]), a[href], input, [tabindex]:not([tabindex="-1"])';

/** The longest the phone's sheet takes to slide down (--dur, with room to spare). */
const CLOSE_MS = 600;

/** More than a browser's own bars take, less than any keyboard. */
const KEYBOARD_MIN = 150;

/** Menus, lists and other dialogs over the reader keep their own Escape. */
const OWN_ESCAPE =
  "[role=menu],[role=listbox],[role=option],[role=combobox],[role=dialog],[role=alertdialog]";

export interface ContentsPanelTab {
  id: "contents" | "highlights";
  label: string;
  /** Shown after the label (Highlights 3). */
  count?: number;
  panel: ReactNode;
}

export function ContentsPanel({
  open,
  onClose,
  tabs,
  search,
  results,
  status = "",
  startAt = "row",
  modal = false,
  returnFocus = () => {},
}: {
  open: boolean;
  onClose(): void;
  tabs: readonly ContentsPanelTab[];
  search?: ReactNode;
  /** The search's results: shown in the tabs' place while there are any to show. */
  results?: ReactNode;
  /** The search's count, or that nothing was found: read out by a screen reader as it changes. */
  status?: string;
  /** Where the focus goes as it opens: the row where the reader is, or the search field. */
  startAt?: "row" | "search";
  /** A phone: the sheet covers the page, as a modal dialog; the rest of the page is inert. */
  modal?: boolean;
  /** Where the focus goes when the panel closes (the Contents button). */
  returnFocus?: () => void;
}) {
  const [tab, setTab] = useState(tabs[0]?.id ?? "contents");
  const ref = useRef<HTMLDivElement>(null);
  /** Open as of the last commit: the effect's cleanup tells a close from leaving the reader. */
  const openRef = useRef(open);
  useLayoutEffect(() => {
    openRef.current = open;
  });
  const startRef = useRef(startAt);
  useLayoutEffect(() => {
    startRef.current = startAt;
  });
  const close = useStableHandler(onClose);
  const back = useStableHandler(returnFocus);

  useEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return;
    // The row where the reader is, else the first row, else the close button. While searching,
    // the result jumped to, else the first result, else the search field.
    const found = panel.querySelector<HTMLElement>(".contents-results");
    const field = panel.querySelector<HTMLElement>(".contents-search input");
    const first =
      startRef.current === "search" && field
        ? field
        : found
          ? (found.querySelector<HTMLElement>(".search-hit[aria-current]") ??
            found.querySelector<HTMLElement>(".search-hit") ??
            panel.querySelector<HTMLElement>(".contents-search input"))
          : (panel.querySelector<HTMLElement>("[role=tabpanel]:not([hidden]) [aria-current]") ??
            panel.querySelector<HTMLElement>(
              "[role=tabpanel]:not([hidden]) :is(.contents-row, .contents-bm-jump, button.hl-item)",
            ) ??
            panel.querySelector<HTMLElement>(".contents-head button"));
    first?.focus({ preventScroll: true });
    first?.scrollIntoView?.({ block: "center" });
    const inert = modal ? around(panel) : [];
    const was = inert.map((el) => el.hasAttribute("inert"));
    for (const el of inert) el.setAttribute("inert", "");
    const onKey = (e: KeyboardEvent) => {
      // The modal sheet keeps the focus: Tab from its last control goes to its first.
      if (modal && e.key === "Tab") {
        const stops = (box: HTMLElement) =>
          [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest("[hidden]"));
        const all = stops(panel);
        const [first, last] = [all[0], all.at(-1)];
        const at = document.activeElement;
        // In the toast (F8 goes there) Tab moves on as usual, and past its end into the panel.
        const toast = at?.closest<HTMLElement>(KEEP);
        const out = toast
          ? e.shiftKey
            ? at === toast || at === stops(toast)[0]
            : at === (stops(toast).at(-1) ?? toast)
          : !panel.contains(at);
        const to = e.shiftKey
          ? out || at === first
            ? last
            : null
          : out || at === last
            ? first
            : null;
        if (to) {
          e.preventDefault();
          // The toast has its own Tab, which would move the focus again.
          e.stopPropagation();
          to.focus();
        }
        return;
      }
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : null;
      const own = t?.closest(OWN_ESCAPE);
      if (own && own !== panel) return;
      // A filled search field empties itself first (SearchField).
      if (t instanceof HTMLInputElement && t.type === "search" && t.value && panel.contains(t))
        return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    // Before the reader's and the shell's own Escape.
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      inert.forEach((el, k) => {
        if (!was[k]) el.removeAttribute("inert");
      });
      // Closed (not left): the focus goes back, unless it went somewhere on purpose.
      const at = document.activeElement;
      if (!openRef.current && (!at || at === document.body || panel.contains(at))) back();
    };
  }, [open, modal, close, back]);

  // The phone's sheet ends above the keyboard. A WebView that does not resize for the keyboard
  // still shrinks its visual viewport: the sheet takes that room, and sits on the keyboard. Closed,
  // it keeps following it until it has slid down.
  /** Stops a sheet's sizing still running (its close not yet over). */
  const unsize = useRef<(() => void) | null>(null);
  useEffect(() => {
    const panel = ref.current;
    const vv = window.visualViewport;
    if (!open || !modal || !panel || !vv) return;
    unsize.current?.();
    // The most room seen at this width: the keyboard takes a good part of it, over the page or by
    // shrinking the window.
    let width = 0;
    let room = 0;
    const fit = () => {
      if (width !== window.innerWidth) [width, room] = [window.innerWidth, 0];
      room = Math.max(room, window.innerHeight, vv.height);
      const upright = room > width;
      panel.toggleAttribute("data-kb", upright && room - vv.height > KEYBOARD_MIN);
      const kb = Math.max(0, window.innerHeight - vv.offsetTop - vv.height);
      panel.style.setProperty("--contents-vv-h", `${vv.height}px`);
      panel.style.setProperty("--contents-kb", `${kb}px`);
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    let timer = 0;
    const onEnd = (e: TransitionEvent) => {
      if (e.target === panel && e.propertyName === "transform") stop();
    };
    const stop = () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
      panel.removeEventListener("transitionend", onEnd);
      window.clearTimeout(timer);
      panel.style.removeProperty("--contents-vv-h");
      panel.style.removeProperty("--contents-kb");
      panel.removeAttribute("data-kb");
      if (unsize.current === stop) unsize.current = null;
    };
    unsize.current = stop;
    return () => {
      // Left, or now a computer: at once. Closed: once the slide down ends (or no slide runs).
      if (openRef.current) return stop();
      panel.addEventListener("transitionend", onEnd);
      timer = window.setTimeout(stop, CLOSE_MS);
    };
  }, [open, modal]);
  useEffect(() => () => unsize.current?.(), []);

  return (
    // A div, so the phone's sheet may be a dialog (an aside may not); a landmark on a computer.
    <div
      ref={ref}
      id="reader-contents"
      className="contents-panel"
      data-look="0.5"
      aria-label="Contents"
      inert={!open}
      aria-hidden={!open}
      {...(modal && open ? { role: "dialog", "aria-modal": true } : { role: "complementary" })}
      {...(open ? { "data-open": "" } : {})}
    >
      <div className="contents-in">
        <div className="contents-grip" aria-hidden>
          <span className="sheet-grip-bar" />
        </div>
        <div className="contents-head">
          {search ?? <span className="contents-head-space" />}
          <Button variant="ghost" icon aria-label="Close Contents" onClick={onClose}>
            <X size={20} aria-hidden />
          </Button>
        </div>
        {/* One status, there all along, so its changes are read out. */}
        <p className="k-sr" role="status" aria-live="polite">
          {status}
        </p>
        {results ? <div className="contents-results">{results}</div> : null}
        {/* Fills the rest of the panel, so the tab's panel scrolls inside it. Kept while the
            results show, so the tab in use stays. */}
        <div className="contents-tabs" hidden={!!results}>
          <Tabs
            aria-label="Contents"
            ruled
            items={tabs.map((t) => ({
              value: t.id,
              label: t.label,
              ...(t.count === undefined ? {} : { count: t.count }),
              content: t.panel,
            }))}
            value={tab}
            onValueChange={(v) => setTab(v as ContentsPanelTab["id"])}
          />
        </div>
      </div>
    </div>
  );
}
