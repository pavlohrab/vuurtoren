/**
 * What shows instead of a black screen when drawing a screen fails: on Android an error while
 * rendering left the whole app black until it was closed (feedback). A screen that fails says so
 * and offers Try again and the way back; anything outside the screens (the shell,
 * the feedback sheet) falls back to a page with Reload.
 */
import {
  Component,
  useEffect,
  useEffectEvent,
  useRef,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { Button } from "@app/ui";
import { takeOver } from "../bootSplash.js";
import { recordError } from "../feedback/feedback.js";
import { markIntroSeen } from "../screens/intro/due.js";
import { useAppInfo } from "./AppInfo.js";
import { focusHeading } from "./focusHeading.js";
import { previousHref } from "./viewTransition.js";

const box = {
  maxWidth: 520,
  margin: "10vh auto",
  padding: "0 16px",
  display: "grid",
  gap: 14,
  color: "var(--ink)",
} as const;

const detail = { margin: 0, color: "var(--ink-muted)", fontSize: 13 } as const;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The bundle frames of a stack, as `file.js:line:col`, the first (where it threw) first. */
function frames(error: unknown): string[] {
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  return [...stack.matchAll(/([\w.-]+\.m?js):(\d+):(\d+)/g)].map((m) => `${m[1]}:${m[2]}:${m[3]}`);
}

/**
 * Where an error came from in the built app (`index-BigcXd_W.js:9:41234`), or "". With the
 * same version built with source maps this names the line of code: a crash we can't reproduce
 * still says where it is.
 */
export function crashPlace(error: unknown): string {
  return frames(error)[0] ?? "";
}

/**
 * Keep the error, three frames and the components it was drawing for the next feedback report
 * (the Worker keeps 300 characters of each error).
 */
export function rememberCrash(error: unknown, componentStack?: string): void {
  const parts = componentStack
    ? [...componentStack.matchAll(/at ([A-Z][\w$]*)/g)].map((m) => m[1]).slice(0, 4)
    : [];
  const text = [
    message(error).slice(0, 120),
    frames(error).slice(0, 3).join(" < "),
    parts.length ? `in ${parts.join(" < ")}` : "",
  ]
    .filter(Boolean)
    .join(" @ ");
  recordError(text.slice(0, 300));
}

/** A screen that failed to draw (the router's error component for every route). */
export function RouteError({ error, info, reset }: ErrorComponentProps) {
  console.error(error);
  const place = crashPlace(error);
  useEffect(() => {
    rememberCrash(error, info?.componentStack);
  }, [error, info]);
  return (
    <div role="alert" style={box}>
      <h1 style={{ fontSize: 24, margin: 0 }}>Something went wrong on this screen</h1>
      <p style={{ margin: 0 }}>Your words and your place in the book are saved.</p>
      <p style={detail}>
        {message(error)}
        {place ? ` (${place})` : ""}
      </p>
      <div className="row">
        <Button variant="primary" onClick={reset}>
          Try again
        </Button>
        <Link to="/library" className="k-btn k-btn--secondary">
          Back to library
        </Link>
      </div>
    </div>
  );
}

/**
 * The intro failed to draw (/intro's error component): no error screen, the first questions come,
 * and the next start doesn't try it again. From Settings it goes back there.
 */
export function IntroError({ error, info }: ErrorComponentProps) {
  const router = useRouter();
  const { demo } = useAppInfo();
  const gone = useRef(false);
  const goOn = useEffectEvent(() => {
    if (gone.current) return; // strict mode mounts twice
    gone.current = true;
    console.warn("The intro can't be drawn:", error);
    rememberCrash(error, info?.componentStack);
    const { from } = router.state.location.search as { from?: string };
    if (from !== "settings" && !demo) markIntroSeen();
    if (from === "settings" && /^\/settings(\?|$)/.test(previousHref(router.history) ?? ""))
      return router.history.back();
    const to = from === "settings" ? "/settings" : demo ? "/" : "/welcome";
    // The loading screen may still stand.
    void router.navigate({ to, replace: true }).finally(takeOver);
  });
  useEffect(() => {
    goOn();
    return focusHeading; // the page after it is there then
  }, []);
  return null;
}

/** Anything outside the screens: a page with Reload instead of nothing at all. */
export class CrashBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack);
    rememberCrash(error, info.componentStack ?? undefined);
  }

  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div role="alert" style={box}>
        <h1 style={{ fontSize: 24, margin: 0 }}>Something went wrong</h1>
        <p style={{ margin: 0 }}>Your words and your place in the book are saved.</p>
        <p style={detail}>
          {message(this.state.error)}
          {crashPlace(this.state.error) ? ` (${crashPlace(this.state.error)})` : ""}
        </p>
        <div className="row">
          <Button variant="primary" onClick={() => location.reload()}>
            Reload
          </Button>
        </div>
      </div>
    );
  }
}
