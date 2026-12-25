/**
 * Focus mode in the reader fills the whole screen: the system bars hidden on Android
 * (MainActivity's `VuurtorenScreen`), the window full screen in the computer app (the desktop
 * bridge), and the browser's full screen on the web. Leaving gives everything back. Failures
 * just mean focus mode without full screen.
 */
import { desktopBridge } from "../desktop/bridge.js";

declare global {
  interface Window {
    VuurtorenScreen?: { setImmersive(on: boolean): void };
  }
}

/** What the app asked the browser for, and whether the browser is still changing to it. */
let wanted = false;
let changing = false;

/** Ask the browser until its full screen is what the app wants: it changes a moment later. */
function settle(): void {
  if (changing || wanted === (document.fullscreenElement != null)) return;
  const asked = wanted;
  const change = asked
    ? document.documentElement.requestFullscreen?.()
    : document.exitFullscreen?.();
  if (!change) return;
  changing = true;
  void change.then(
    () => {
      changing = false;
      settle();
    },
    () => {
      changing = false;
      // Refused: not asked again, unless the app wants the other one by now.
      if (wanted !== asked) settle();
    },
  );
}

export function setFullScreen(on: boolean): void {
  try {
    if (window.VuurtorenScreen) {
      window.VuurtorenScreen.setImmersive(on);
      return;
    }
    const desk = desktopBridge();
    if (desk?.fullscreen) {
      void desk.fullscreen(on).catch(() => {});
      return;
    }
    wanted = on;
    settle();
  } catch {
    // No full screen here: focus mode still hides the bars.
  }
}

/**
 * Leaving full screen another way (the browser's own Esc, the computer's window buttons) calls
 * `onLeft`, so focus mode ends with it. Returns the clean-up. Not on Linux: there the window
 * answers with what the app last asked for (tao), so full screen ended by the window manager goes
 * unnoticed, and Esc and the button leave focus mode.
 */
export function onFullScreenLeft(onLeft: () => void): () => void {
  if (window.VuurtorenScreen) return () => {};
  const desk = desktopBridge();
  if (desk?.fullscreen) {
    const { isFullscreen } = desk;
    if (!isFullscreen) return () => {};
    /** The window has been full: a resize before that is on the way to it. */
    let full = false;
    let live = true;
    const resized = () =>
      void isFullscreen().then(
        (now) => {
          if (live && full && !now) onLeft();
          full = now;
        },
        () => {},
      );
    window.addEventListener("resize", resized);
    return () => {
      live = false;
      window.removeEventListener("resize", resized);
    };
  }
  const changed = () => {
    // Not a change the app asked for.
    if (!document.fullscreenElement && !changing) onLeft();
  };
  document.addEventListener("fullscreenchange", changed);
  return () => document.removeEventListener("fullscreenchange", changed);
}
