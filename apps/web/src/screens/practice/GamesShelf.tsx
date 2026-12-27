/** The games on a computer, over the whole width: one or two in wide rows, more beside each other. */
import type { ReactNode } from "react";
import type { ExerciseKind } from "@app/core";
import "./gamesShelf.css";

export interface Game {
  id: string;
  title: string;
  /** Its drawing, 160 by 84. */
  art: ReactNode;
}

/** Two pairs of cards, each joined by a line. */
const PairsArt = () => (
  <svg viewBox="0 0 160 84">
    <path className="gm-line" d="M58 62C80 62 80 22 102 22" />
    <path className="gm-line gm-line--on" d="M58 22C80 22 80 62 102 62" />
    {(
      [
        [8, 10, true],
        [8, 50, false],
        [102, 10, false],
        [102, 50, true],
      ] as const
    ).map(([x, y, on]) => (
      <g key={`${x} ${y}`} className={on ? "gm-card gm-card--on" : "gm-card"}>
        <rect x={x} y={y} width="50" height="24" />
        <path d={`M${x + 11} ${y + 12}h28`} />
      </g>
    ))}
  </svg>
);

/** A new game is one line here. The phone has the same list as slips. */
export const GAMES: (Game & { kind: ExerciseKind })[] = [
  { id: "pairs", kind: "pairs", title: "Match the pairs", art: <PairsArt /> },
];

export function GamesShelf<G extends Game>({
  games,
  onPlay,
  busy,
  said,
}: {
  games: G[];
  onPlay: (game: G) => void;
  /** The game that is being prepared. */
  busy: string | null;
  /** What there is to say about it, under it. */
  said: (game: G) => ReactNode;
}) {
  const few = games.length < 3;
  return (
    <ul className="gm-g" data-few={few || undefined}>
      {games.map((game) => (
        <li key={game.id}>
          <button
            type="button"
            className="gm"
            aria-busy={busy === game.id || undefined}
            aria-disabled={busy === game.id || undefined}
            onClick={() => {
              if (busy !== game.id) onPlay(game);
            }}
          >
            <span className="gm-art" aria-hidden="true">
              {game.art}
            </span>
            <span className="gm-title">{game.title}</span>{" "}
            {few ? <span className="gm-play k-btn k-btn--secondary">Play</span> : null}
            {busy === game.id ? <span className="k-spinner" aria-hidden="true" /> : null}
          </button>
          {said(game)}
        </li>
      ))}
    </ul>
  );
}
