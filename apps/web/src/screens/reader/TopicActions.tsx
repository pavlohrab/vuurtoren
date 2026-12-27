import { Link } from "@tanstack/react-router";
import { Highlighter } from "lucide-react";
import type { ReactNode } from "react";
import { useReaderLeave } from "./readerReturn.js";

/**
 * Under a grammar note on the word card: the topic, and "Show in the text". Also the name of a
 * topic under "More about this word", with its level as `children`; the link there is named by the
 * title alone, so it does not double "Open the topic" of the line above.
 */
export function TopicActions({
  id,
  title,
  onShow,
  children,
}: {
  id: string;
  title: string;
  onShow?: (() => void) | undefined;
  children?: ReactNode;
}) {
  const leave = useReaderLeave();
  return (
    <div className="word-grammar-actions">
      <Link
        to="/grammar/$topic"
        params={{ topic: id }}
        className="k-link"
        onClick={() => leave?.(id)}
        aria-label={children ? undefined : `Open the topic: ${title}`}
      >
        {title}
      </Link>
      {children}
      {onShow ? (
        <button
          type="button"
          className="word-grammar-focus"
          aria-label={`Show in the text: ${title}`}
          onClick={onShow}
        >
          <Highlighter size={14} aria-hidden /> Show in the text
        </button>
      ) : null}
    </div>
  );
}
