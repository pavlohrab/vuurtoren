import { Component } from "react";
import { MOTION } from "@app/ui";
import type { TextListItem } from "../../services/types.js";
import { inSight } from "../../shell/inSight.js";
import { readingState } from "./shelving.js";

interface Props {
  texts: TextListItem[] | undefined;
  /** What Your texts shows (the shelf, search, sort): a change of it shows at once. */
  viewKey: string;
  moves: boolean;
}

/** Where everything stood, in the window. */
interface Places {
  viewKey: string;
  root: DOMRect;
  width: number;
  known: Set<string>;
  done: Set<string>;
  /** By shelf and text: a text can stand on two shelves. */
  covers: Map<string, { textId: string; shelf: string; box: DOMRect }>;
  /** The shelves by id, and every other part of the page from Your texts down. */
  parts: Map<string | Element, { el: Element; box: DOMRect }>;
  /** How far each row was scrolled sideways. */
  scrolled: Map<Element, number>;
}

/** Library as it was when it was left, for the text that is finished in the reader. */
let left: Places | null = null;

/** For tests: a new start of the app. */
export function forgetPlaces(): void {
  left = null;
}

const shelfOf = (el: Element) =>
  el.closest("[data-shelf-id]")?.getAttribute("data-shelf-id") ?? "grid";

function measure({ texts = [], viewKey }: Props): Places | null {
  const root = document.querySelector(".library");
  if (!root) return null;
  const covers: Places["covers"] = new Map();
  for (const el of root.querySelectorAll("[data-leave-key]")) {
    const [textId, shelf] = [el.getAttribute("data-leave-key")!, shelfOf(el)];
    covers.set(`${shelf}\n${textId}`, { textId, shelf, box: el.getBoundingClientRect() });
  }
  const parts: Places["parts"] = new Map();
  const own = root.querySelector(".lib-own");
  let after = false;
  for (const el of [...(own?.children ?? []), ...root.children]) {
    if (el === own) after = true;
    else if (el.parentElement === own || (after && !el.matches(".lib-flights")))
      parts.set(el.getAttribute("data-shelf-id") ?? el, { el, box: el.getBoundingClientRect() });
  }
  return {
    viewKey,
    root: root.getBoundingClientRect(),
    width: window.innerWidth,
    known: new Set(texts.map((t) => t.id)),
    done: new Set(texts.filter((t) => readingState(t).kind === "done").map((t) => t.id)),
    covers,
    parts,
    scrolled: new Map([...root.querySelectorAll(".lib-row")].map((el) => [el, el.scrollLeft])),
  };
}

/**
 * How Your texts changes when the list of texts does: a finished text moves to its place, the
 * covers it passes and the page below move over with it, and a new text fades in. Everything
 * stands at its place from the start, so a press works at once and an animation that is cut off
 * leaves nothing behind. A class, because only `getSnapshotBeforeUpdate` sees the page as it was.
 */
export class ShelfMotion extends Component<Props> {
  private running = new Set<Animation>();

  override componentDidMount() {
    if (this.props.texts) this.back();
  }

  override getSnapshotBeforeUpdate(prev: Props): Places | null {
    const { texts, viewKey } = this.props;
    if (!prev.texts || !texts || prev.texts === texts || prev.viewKey !== viewKey) return null;
    const known = new Set(prev.texts.map((t) => t.id));
    const done = new Set(
      prev.texts.filter((t) => readingState(t).kind === "done").map((t) => t.id),
    );
    const changed = texts.some(
      (t) => !known.has(t.id) || (readingState(t).kind === "done" && !done.has(t.id)),
    );
    return changed ? measure(prev) : null;
  }

  override componentDidUpdate(prev: Props, _state: unknown, before: Places | null) {
    if (before) this.play(before, true);
    else if (!prev.texts && this.props.texts) this.back();
  }

  override componentWillUnmount() {
    if (this.props.texts) left = measure(this.props);
    this.stop();
  }

  /** Library opens again: from where the covers stood when it was left. */
  private back() {
    const before = left;
    left = null;
    if (before && before.viewKey === this.props.viewKey && before.width === window.innerWidth)
      this.play(before, false);
  }

  private stop() {
    for (const a of [...this.running]) a.cancel();
    this.running.clear();
    document.querySelector(".library > .lib-flights")?.remove();
  }

  private run(el: Element, frames: Keyframe[], duration: number, over?: () => void) {
    if (typeof el.animate !== "function") return over?.();
    const easing = duration === MOTION.slow ? MOTION.easeInOut : MOTION.easeOut;
    const a = el.animate(frames, { duration, easing });
    this.running.add(a);
    a.onfinish = a.oncancel = () => {
      this.running.delete(a);
      over?.();
    };
  }

  private play(before: Places, live: boolean) {
    // The places before were read with the moves that still ran: the new ones start from there.
    this.stop();
    // A row that snaps goes along with the cover it stood at, and a new first cover would be out
    // of sight: the row keeps its place.
    if (live) for (const [row, x] of before.scrolled) if (row.scrollLeft !== x) row.scrollLeft = x;
    const now = measure(this.props);
    if (!now) return;
    const finished = [...now.done].filter((id) => before.known.has(id) && !before.done.has(id));
    const added = [...now.known].filter((id) => !before.known.has(id));
    if (!finished.length && !added.length) return;
    const at = new Map<string, Element>();
    for (const el of document.querySelectorAll(".library [data-leave-key]"))
      at.set(`${shelfOf(el)}\n${el.getAttribute("data-leave-key")}`, el);
    const fade = (key: string) => {
      if (inSight(now.covers.get(key)!.box))
        this.run(at.get(key)!, [{ opacity: 0 }, { opacity: 1 }], MOTION.base);
    };

    // The page may be scrolled to another place than when it was left.
    const shift = live
      ? { x: 0, y: 0 }
      : { x: now.root.left - before.root.left, y: now.root.top - before.root.top };
    /** The shelves that got or lost a text. */
    const rows = new Set<string>();
    for (const id of [...finished, ...added]) {
      const come = [...now.covers].filter(([k, c]) => c.textId === id && !before.covers.has(k));
      const gone = [...before.covers].filter(([k, c]) => c.textId === id && !now.covers.has(k));
      for (const [, c] of [...come, ...gone]) rows.add(c.shelf);
      const from = finished.includes(id) ? gone[0]?.[1].box : undefined;
      for (const [key, c] of come) {
        const start = from && new DOMRect(from.x + shift.x, from.y + shift.y, from.width);
        if (!this.props.moves || !start) fade(key);
        else if (inSight(c.box) || inSight(new DOMRect(start.x, start.y, from.width, from.height)))
          this.fly(at.get(key)!, start, c.box, now.root);
      }
    }
    if (!this.props.moves) return;

    for (const [key, c] of now.covers) {
      const old = before.covers.get(key);
      if (!old || !rows.has(c.shelf)) continue;
      const [was, is] = [before.parts.get(c.shelf)?.box, now.parts.get(c.shelf)?.box];
      const x = old.box.left - (was?.left ?? 0) - (c.box.left - (is?.left ?? 0));
      const y = old.box.top - (was?.top ?? 0) - (c.box.top - (is?.top ?? 0));
      this.move(at.get(key)!, x, y, c.box);
    }
    if (live)
      for (const [key, p] of now.parts) {
        const old = before.parts.get(key);
        // Something without a box (a sheet, a dialog) does not take part.
        if (old?.box.height && p.box.height) this.move(p.el, 0, old.box.top - p.box.top, p.box);
      }
  }

  private move(el: Element, x: number, y: number, to: DOMRect) {
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) return;
    if (!inSight(to) && !inSight(new DOMRect(to.x + x, to.y + y, to.width, to.height))) return;
    this.run(el, [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], MOTION.slow);
  }

  /**
   * A copy of the cover flies, because a shelf cuts off what leaves it. The cover itself stands at
   * its place already and takes the press; it shows when the copy lands.
   */
  private fly(el: Element, from: DOMRect, to: DOMRect, root: DOMRect) {
    const layer =
      document.querySelector(".library > .lib-flights") ??
      document.querySelector(".library")!.appendChild(document.createElement("ul"));
    layer.className = "lib-flights";
    layer.setAttribute("aria-hidden", "true");
    layer.setAttribute("inert", "");
    const copy = el.cloneNode(true) as HTMLElement;
    copy.removeAttribute("data-leave-key");
    for (const p of copy.querySelectorAll("[data-text-id], [id]")) {
      p.removeAttribute("data-text-id");
      p.removeAttribute("id");
    }
    copy.style.left = `${to.left - root.left}px`;
    copy.style.top = `${to.top - root.top}px`;
    copy.style.width = `${to.width}px`;
    layer.append(copy);
    // Its band unrolls once the cover has landed (library.css).
    el.setAttribute("data-landed", "");
    this.run(el, [{ opacity: 0 }, { opacity: 0 }], MOTION.slow);
    const [x, y] = [from.left - to.left, from.top - to.top];
    this.run(
      copy,
      [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }],
      MOTION.slow,
      () => {
        copy.remove();
        if (!layer.children.length) layer.remove();
      },
    );
  }

  override render() {
    return null;
  }
}
