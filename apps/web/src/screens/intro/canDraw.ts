/** A 2D canvas is there. In a file of its own, so the start can ask without the intro's file. */
export function canDraw(): boolean {
  try {
    return !!document.createElement("canvas").getContext("2d");
  } catch {
    return false;
  }
}
