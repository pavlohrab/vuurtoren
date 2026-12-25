/** Words in Anki: what Vuurtoren does not plan, and the way to move them (197). */
import { MoveWordsLine } from "../../shell/MoveWordsLine.js";
import { Lighthouse } from "./Lighthouse.js";
import { NextLevel } from "./NextLevel.js";
import { useWeather } from "./useWeather.js";

export function MoveWords() {
  const { weather } = useWeather(true);
  return (
    <section className="td-move">
      <Lighthouse weather={weather} lit={!!weather?.lit} />
      <div>
        <MoveWordsLine />
        <NextLevel />
      </div>
    </section>
  );
}
