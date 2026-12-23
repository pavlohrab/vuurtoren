import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./Button.js";

export interface NoticeAction {
  label: string;
  onAct: () => void;
}

export interface NoticeLineProps {
  tone?: "plain" | "problem";
  children: ReactNode;
  action?: NoticeAction;
  /** Where one is not enough: the choices, in their order. */
  actions?: NoticeAction[];
  onClose?: () => void;
}

/** One line that says what happened or what still works (element 13), said politely. */
export function NoticeLine({
  tone = "plain",
  children,
  action,
  actions,
  onClose,
}: NoticeLineProps) {
  return (
    <div className="k-notice k-noteline" data-tone={tone} role="status">
      <div className="k-noteline-body">
        <span>{children}</span>
        {(actions ?? (action ? [action] : [])).map((a) => (
          <button key={a.label} type="button" className="k-link k-link--sm" onClick={a.onAct}>
            {a.label}
          </button>
        ))}
      </div>
      {onClose ? (
        <Button variant="ghost" icon aria-label="Close" onClick={onClose}>
          <X size={18} aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}
