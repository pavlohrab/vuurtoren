/** With words in Anki: what Vuurtoren does not plan, and the way to move them (197). */
import { Link } from "@tanstack/react-router";

export function MoveWordsLine() {
  return (
    <div className="pl-move">
      <p>Your words are in Anki. Move them to Vuurtoren to get daily lessons and the words goal.</p>
      <Link
        to="/settings"
        search={{ section: "words" }}
        hash="cards-h"
        className="k-btn k-btn--secondary"
      >
        Move my words
      </Link>
    </div>
  );
}
