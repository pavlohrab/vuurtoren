/**
 * What shows instead of a black screen when drawing a screen fails: on Android an error while
 * rendering left the whole app black until it was closed (feedback). A screen that fails says so
 * and offers Reload, the way back, the error itself and, with a feedback key, sending it; anything outside
 * the screens (the shell, the feedback sheet) falls back to a page with Reload.
 */
import {
  Component,
  useContext,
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
import { TellPavlo } from "../feedback/FeedbackSheet.js";
import { markIntroSeen } from "../screens/intro/due.js";
import { withoutAddress } from "../services/errors.js";
import { useAppInfo } from "./AppInfo.js";
import { focusHeading } from "./focusHeading.js";
import { useIsComputer } from "./isComputer.js";
import { LonePage, onThisDevice } from "./LonePage.js";
import { InShellContext } from "./PageFrame.js";
import { previousHref } from "./viewTransition.js";

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The error as it is kept or sent: no server's address in it. */
function cleaned(error: unknown): string {
  return withoutAddress(message(error), error);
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
    cleaned(error).slice(0, 120),
    frames(error).slice(0, 3).join(" < "),
    parts.length ? `in ${parts.join(" < ")}` : "",
  ]
    .filter(Boolean)
    .join(" @ ");
  recordError(text.slice(0, 300));
}

/** What both pages say: the screen stopped, the data is where it was. */
function Stopped() {
  return (
    <p role="alert">This screen stopped working. Your words and texts are safe {onThisDevice()}.</p>
  );
}

function Reload() {
  return (
    <Button variant="primary" onClick={() => location.reload()}>
      Reload
    </Button>
  );
}

/** The error as it was, folded away: for the person to read, with a feedback key or without. */
function Details({ error }: { error: unknown }) {
  const place = crashPlace(error);
  return (
    <details className="error-notice-details">
      <summary>Technical details</summary>
      <code>{place ? `${message(error)} (${place})` : message(error)}</code>
    </details>
  );
}

/** A screen that failed to draw (the router's error component for every route). */
export function RouteError({ error, info }: ErrorComponentProps) {
  console.error(error);
  const place = crashPlace(error);
  // A crash of the shell itself leaves no shell around this page. A computer's page then needs its
  // own sheet and main; a phone's looks the same either way.
  const inShell = useContext(InShellContext);
  const computer = useIsComputer(false);
  useEffect(() => {
    rememberCrash(error, info?.componentStack);
  }, [error, info]);
  return (
    <LonePage title="Something went wrong" alone={computer && !inShell}>
      <Stopped />
      <div className="lone-act">
        <Reload />
        {/* The rest of the app still works. */}
        <Link to="/library" className="k-link">
          Back to library
        </Link>
        <TellPavlo
          link
          label="Send the details"
          error={place ? `${cleaned(error)} (${place})` : cleaned(error)}
        />
      </div>
      <Details error={error} />
    </LonePage>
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
export class CrashBoundary extends Component<
  { children: ReactNode },
  { failed: boolean; error?: unknown }
> {
  override state: { failed: boolean; error?: unknown } = { failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack);
    rememberCrash(error, info.componentStack ?? undefined);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <LonePage title="Something went wrong" alone>
        <Stopped />
        <div className="lone-act">
          <Reload />
        </div>
        <Details error={this.state.error} />
      </LonePage>
    );
  }
}
