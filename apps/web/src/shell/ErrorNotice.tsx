import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@app/ui";
import { NO_DAY_LIST, describeError } from "../services/errors.js";
import { recordError } from "../feedback/feedback.js";
import { TellPavlo } from "../feedback/FeedbackSheet.js";

interface ErrorNoticeProps {
  error: unknown;
  /** A screen's own words for this error; its details and links stay. */
  said?: { message: string; next: ReactNode };
  /** Shown when the error has no plain message of its own. */
  fallback?: string;
  /** Prefix such as "The import did not work." */
  title?: string;
  onRetry?: (() => void) | undefined;
  /** More buttons after Try again (e.g. Remove). */
  actions?: ReactNode;
  /** Offer "Open Settings" for Anki and language-server errors (off on the Settings page). */
  settingsLink?: boolean;
  retryDisabled?: boolean;
  /** "status" for an error that is not new (it is shown, not announced). */
  role?: "alert" | "status";
}

/** A plain error: cause, next step, Try again, a Settings link when it helps, details on demand. */
export function ErrorNotice({
  error,
  said,
  fallback,
  title,
  onRetry,
  actions,
  settingsLink = true,
  retryDisabled = false,
  role = "alert",
}: ErrorNoticeProps) {
  const f = { ...describeError(error, fallback), ...said };
  const settings = settingsLink && (f.go || f.source === "nlp" || f.source === "anki");
  recordError(f.message);
  return (
    <div className="error-notice" role={role}>
      <p className="error-notice-message">
        {title ? <strong>{title} </strong> : null}
        {/* Under a title, the day's list adds nothing. It stays in the details. */}
        {title && f.message === NO_DAY_LIST ? null : f.message}
      </p>
      {f.next ? <p className="error-notice-next">{f.next}</p> : null}
      {
        <div className="row">
          {onRetry ? (
            <Button size="sm" onClick={onRetry} disabled={retryDisabled}>
              Try again
            </Button>
          ) : null}
          {actions}
          {settings ? (
            <Link
              to="/settings"
              {...(f.go
                ? {
                    search: { section: f.go.section, ...(f.go.fold ? { fold: f.go.fold } : {}) },
                  }
                : {})}
              className="k-btn k-btn--secondary k-btn--sm"
            >
              {f.go ? `${f.go.label} →` : "Open Settings"}
            </Link>
          ) : null}
          <TellPavlo error={f.message} />
        </div>
      }
      {f.details ? (
        <details className="error-notice-details">
          <summary className="k-press">Technical details</summary>
          <code>{f.details}</code>
        </details>
      ) : null}
    </div>
  );
}
