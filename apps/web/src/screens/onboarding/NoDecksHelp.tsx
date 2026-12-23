import { Link } from "@tanstack/react-router";

/**
 * Shown instead of "No nl vocabulary decks found": Vuurtoren has no decks to read yet, which is
 * fine. Points to onboarding and to Settings → Cards and new words.
 */
export function NoDecksHelp() {
  return (
    <div className="ob-note stack" role="status" style={{ gap: 6 }}>
      <strong>Vuurtoren has no Dutch decks to read yet.</strong>
      <span>
        <Link to="/welcome">Set up decks step by step</Link> · or choose them under Cards and new
        words.
      </span>
    </div>
  );
}
