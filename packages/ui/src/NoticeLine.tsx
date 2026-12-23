import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./Button.js";

export interface NoticeLineProps {
  tone?: "plain" | "problem";
  children: ReactNode;
  action?: { label: string; onAct: () => void };
  onClose?: () => void;
}

/** One line that says what happened or what still works (element 13), said politely. */
export function NoticeLine({ tone = "plain", children, action, onClose }: NoticeLineProps) {
  return (
    <div className="k-notice k-noteline" data-tone={tone} role="status">
      <div className="k-noteline-body">
        <span>{children}</span>
        {action ? (
          <button type="button" className="k-link k-link--sm" onClick={action.onAct}>
            {action.label}
          </button>
        ) : null}
      </div>
      {onClose ? (
        <Button variant="ghost" icon aria-label="Close" onClick={onClose}>
          <X size={18} aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}
