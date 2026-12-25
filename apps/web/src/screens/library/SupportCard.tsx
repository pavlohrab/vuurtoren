/**
 * The card asking for support, shown by the rules in `support.ts`. Never a pop-up, never during a
 * review or while reading. Support and Not now both put it away until the next ask; Don't ask
 * again is final (the menu keeps its Support button).
 */
import { Heart } from "lucide-react";
import { Button } from "@app/ui";
import { SUPPORT_URL, answerSupport } from "../../support.js";
import "./libraryNotes.css";

export function SupportCard({ onDone }: { onDone: () => void }) {
  const answer = (never: boolean) => {
    answerSupport(never);
    onDone();
  };

  return (
    <aside className="lib-card" aria-labelledby="support-card-h">
      <Heart size={18} className="lib-card-icon" aria-hidden />
      <div className="lib-card-text">
        <h2 id="support-card-h" className="lib-card-title">
          Vuurtoren is made by one person.
        </h2>
        <p className="lib-card-hint">If it helps you, you can support it.</p>
      </div>
      <div className="lib-card-actions">
        <a
          className="k-btn k-btn--secondary"
          href={SUPPORT_URL}
          target="_blank"
          rel="noreferrer"
          onClick={() => answer(false)}
        >
          Support
        </a>
        <Button variant="ghost" onClick={() => answer(false)}>
          Not now
        </Button>
        <Button variant="ghost" onClick={() => answer(true)}>
          Don't ask again
        </Button>
      </div>
    </aside>
  );
}
