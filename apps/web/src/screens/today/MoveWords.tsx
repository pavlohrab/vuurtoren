/** Words in Anki: what Vuurtoren does not plan, and the way to move them (197). */
import { Link } from "@tanstack/react-router";
import { Lighthouse } from "./Lighthouse.js";
import { NextLevel } from "./NextLevel.js";
import { useWeather } from "./useWeather.js";

export function MoveWords() {
  const { weather } = useWeather(true);
  return (
    <section className="td-move">
      <Lighthouse weather={weather} lit={!!weather?.lit} />
      <div>
        <p>
          Your words are in Anki. Move them to Vuurtoren to get daily lessons and the words goal.
        </p>
        <Link
          to="/settings"
          search={{ section: "words" }}
          hash="cards-h"
          className="k-btn k-btn--secondary"
        >
          Move my words
        </Link>
        <NextLevel />
      </div>
    </section>
  );
}
