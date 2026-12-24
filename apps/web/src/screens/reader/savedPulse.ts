import { MOTION } from "@app/ui";
import { reducedMotion } from "./flowAnchor.js";

const LAST = { duration: 500, easing: MOTION.easeOut };

/**
 * A word that was just saved draws its line and settles once. It is a copy over the word that
 * moves: an inline word takes no transform, and as a block it could break its line elsewhere.
 */
export function pulseSaved(el: HTMLElement | null): void {
  const boxes = el?.getClientRects();
  // A word broken over two lines keeps still.
  if (!el || boxes?.length !== 1 || reducedMotion() || typeof el.animate !== "function") return;
  const box = boxes[0]!;
  const own = getComputedStyle(el);
  const copy = document.createElement("span");
  copy.className = "word-saved";
  copy.setAttribute("aria-hidden", "true");
  copy.lang = "nl";
  copy.textContent = el.textContent;
  Object.assign(copy.style, {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    font: own.font,
    letterSpacing: own.letterSpacing,
    lineHeight: `${box.height}px`,
    color: own.color,
  });
  const line = copy.appendChild(document.createElement("i"));
  document.body.append(copy);
  el.style.opacity = "0";
  const lift = copy.animate(
    [{ transform: "none" }, { transform: "scale(1.05)", offset: 0.35 }, { transform: "none" }],
    LAST,
  );
  line.animate([{ transform: "scaleX(0)" }, { transform: "none" }], LAST);
  const done = () => {
    copy.remove();
    el.style.opacity = "";
  };
  lift.finished.then(done, done);
}
