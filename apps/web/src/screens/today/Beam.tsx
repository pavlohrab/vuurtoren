/** The day as light: the lighthouse, and a segment for each lesson that fills as it is done. */
import type { CSSProperties } from "react";

/** The tower's walls lean, so its bands are cut to them. */
const left = (y: number) => (14.5 - (y - 27) * 0.0909).toFixed(2);
const right = (y: number) => (25.5 + (y - 27) * 0.0909).toFixed(2);
const band = (a: number, b: number) =>
  `M${left(a)} ${a}L${right(a)} ${a}L${right(b)} ${b}L${left(b)} ${b}Z`;

function Tower({ lit }: { lit: boolean }) {
  return (
    <svg className="td-lh" width="40" height="72" viewBox="0 0 40 72" focusable="false">
      <path
        className="td-lh-rock"
        d="M1.5 71.5C5 67.2 9 65.6 13 65.6H27C31 65.6 35 67.2 38.5 71.5Z"
      />
      <path
        className="td-lh-hatch"
        d="M5.5 70.6l3.2-3M9.6 70.8l3.4-3.8M27 70.8l3.4-3.8M31.3 70.6l3.2-3"
      />
      <path className="td-lh-body" d="M11 65.6L14.5 27H25.5L29 65.6Z" />
      <path className="td-lh-ink" d={band(35, 41) + band(50, 56)} />
      <path className="td-lh-line" d="M18.2 65.6V61.6a1.8 1.8 0 0 1 3.6 0V65.6M20 3.3V1" />
      <path className="td-lh-ink" d="M19.1 45h1.8v2.8h-1.8zM12 25h16v2.2h-16z" />
      <path
        className="td-lh-rail"
        d="M12.6 21.2H27.4M12.6 21.2V25M16.3 21.2V25M20 21.2V25M23.7 21.2V25M27.4 21.2V25"
      />
      <rect
        className={lit ? "td-lh-fire" : "td-lh-glass"}
        x="15.4"
        y="12.6"
        width="9.2"
        height="8.6"
      />
      {lit ? <circle className="td-lh-core" cx="20" cy="16.9" r="2.6" /> : null}
      <path className="td-lh-rail" d="M15.4 12.6h9.2v8.6h-9.2zM18.5 12.6v8.6M21.5 12.6v8.6" />
      <path className="td-lh-ink" d="M14.4 12.8Q14.6 7.4 20 6.4Q25.4 7.4 25.6 12.8Z" />
      <circle className="td-lh-ink" cx="20" cy="4.7" r="1.35" />
    </svg>
  );
}

/** Between two segments, px. */
const GAP = 3;

/** `done` counts lessons: 2.5 is two and a half. */
export function Beam({ lessons, done, lit }: { lessons: number; done: number; lit: boolean }) {
  const share = lessons > 0 ? Math.min(1, done / lessons) : 0;
  // The cone starts at the lantern (26 px before the track) and ends where the fill ends, so it
  // counts the gaps it has passed.
  const passed = GAP * Math.max(0, Math.ceil(done) - 1);
  const gaps = GAP * Math.max(0, lessons - 1);
  const half = 4 + 4 * share;
  return (
    <div className="td-beam" aria-hidden="true">
      {lit && done > 0 ? (
        <i
          className="td-beam-cone"
          style={{
            top: 23 - half,
            height: 2 * half,
            width: `calc(${26 + passed}px + (100% - ${50 + gaps}px) * ${share.toFixed(4)})`,
          }}
        />
      ) : null}
      <Tower lit={lit} />
      <span className="td-beam-track">
        {Array.from({ length: lessons }, (_, i) => (
          <span className="td-beam-seg" key={i}>
            <i
              className="td-beam-fill"
              style={{ "--f": String(Math.max(0, Math.min(1, done - i))) } as CSSProperties}
            />
          </span>
        ))}
      </span>
    </div>
  );
}
