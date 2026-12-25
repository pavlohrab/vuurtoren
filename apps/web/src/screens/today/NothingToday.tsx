/** A day with nothing to do: new words, the common words again, or the way to Practice. */
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { Plate, RowLink } from "@app/ui";
import { CommonWords, useCommonWordsAgain } from "./CommonWords.js";
import { Lighthouse } from "./Lighthouse.js";
import { MoreWords } from "./MoreWords.js";
import { NextLevel } from "./NextLevel.js";
import { useWeather } from "./useWeather.js";

export function NothingToday() {
  const id = useId();
  const { weather } = useWeather(true);
  const again = useCommonWordsAgain();
  return (
    <section className="td-plate" aria-labelledby={id}>
      <Plate as="div">
        <div className="td-beam" aria-hidden="true">
          <Lighthouse weather={weather} lit />
        </div>
        <h2 className="td-title" id={id}>
          No exercises today
        </h2>
        <NextLevel />
        <div className="td-act">
          {again.data ? (
            <CommonWords from={again.data.from} />
          ) : (
            <MoreWords
              finished={false}
              waiting={again.isPending}
              last={
                <ul className="k-list td-on">
                  <li>
                    <RowLink label="Practice" link={<Link to="/practice" />} />
                  </li>
                </ul>
              }
            />
          )}
        </div>
      </Plate>
    </section>
  );
}
