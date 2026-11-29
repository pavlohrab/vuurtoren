/**
 * What shows instead of a black screen when drawing a screen fails: on Android an error while
 * rendering left the whole app black until it was closed (feedback, 28 Nov). A screen that
 * fails says so and offers Try again and the way back; anything outside the screens (the shell,
 * the feedback sheet) falls back to a page with Reload.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link, type ErrorComponentProps } from "@tanstack/react-router";
import { Button } from "@app/ui";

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

/** A screen that failed to draw (the router's error component for every route). */
export function RouteError({ error, reset }: ErrorComponentProps) {
  console.error(error);
  return (
    <div role="alert" style={box}>
      <h1 style={{ fontSize: 24, margin: 0 }}>Something went wrong on this screen</h1>
      <p style={{ margin: 0 }}>Your words and your place in the book are saved.</p>
      <p style={detail}>{message(error)}</p>
      <div className="row">
        <Button variant="primary" onClick={reset}>
          Try again
        </Button>
        <Link to="/" className="k-btn k-btn--secondary">
          Back to library
        </Link>
      </div>
    </div>
  );
}

/** Anything outside the screens: a page with Reload instead of nothing at all. */
export class CrashBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div role="alert" style={box}>
        <h1 style={{ fontSize: 24, margin: 0 }}>Something went wrong</h1>
        <p style={{ margin: 0 }}>Your words and your place in the book are saved.</p>
        <p style={detail}>{message(this.state.error)}</p>
        <div className="row">
          <Button variant="primary" onClick={() => location.reload()}>
            Reload
          </Button>
        </div>
      </div>
    );
  }
}
