/** After the turn of a card its meaning is in sight, with the smallest scroll. */

/** Room between the meaning and the edge of the part that scrolls (px). */
const EDGE = 12;

/**
 * Where the meaning stands: a word's own line, or on a card with its own template the first text or
 * picture that shows from Anki's `id="answer"` on. That mark is a line over the answer in most
 * templates, and in some the element that holds it.
 */
function meaningAt(card: Element): DOMRect | undefined {
  const own = card.querySelector(".review-gloss");
  if (own) return own.getBoundingClientRect();
  const html = card.querySelector(".review-html");
  const mark = html?.querySelector("#answer");
  if (!html || !mark) return undefined;
  const nodes = document.createTreeWalker(html, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  nodes.currentNode = mark;
  for (let n = nodes.nextNode(); n; n = nodes.nextNode()) {
    if (n instanceof Element ? n.tagName !== "IMG" : !n.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNode(n);
    const at = range.getBoundingClientRect();
    // A closed hint and a picture that is not there yet have no height.
    if (at.height > 0) return at;
  }
  return undefined;
}

/**
 * Scrolls the meaning of the turned `card` into sight, and again when a picture on it has loaded.
 * The learner's own scroll stands. Gives back what ends it.
 */
export function showMeaning(card: Element): (() => void) | undefined {
  const zone = card.closest(".k-lesson-scroll");
  if (!zone) return undefined;
  let left = zone.scrollTop;
  const show = () => {
    if (zone.scrollTop !== left) return;
    const at = meaningAt(card);
    if (!at) return;
    const room = zone.getBoundingClientRect();
    const by = Math.min(at.bottom + EDGE - room.bottom, at.top - EDGE - room.top);
    if (by > 0) zone.scrollTop += by;
    left = zone.scrollTop;
  };
  show();
  // A load does not bubble.
  card.addEventListener("load", show, true);
  return () => card.removeEventListener("load", show, true);
}
