import { Link } from "@tanstack/react-router";
import { Highlighter } from "lucide-react";
import { useReaderLeave } from "./readerReturn.js";

/** Under a grammar note on the word card: the topic, and "Show in the text". */
export function TopicActions({
  id,
  title,
  onShow,
}: {
  id: string;
  title: string;
  onShow?: (() => void) | undefined;
}) {
  const leave = useReaderLeave();
  return (
    <div className="word-grammar-actions">
      <Link
        to="/grammar/$topic"
        params={{ topic: id }}
        className="k-link"
        onClick={() => leave?.(id)}
        aria-label={`Open the topic: ${title}`}
      >
        {title}
      </Link>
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
