import type { AppServices } from "../../services/types.js";

type LessonSources = Awaited<ReturnType<NonNullable<AppServices["lessonSources"]>>>;

export function BackTomorrow({ src }: { src: LessonSources | null | undefined }) {
  return src?.tomorrow.length ? (
    <section className="practice-box">
      <h2 className="practice-box-h">Back tomorrow</h2>
      <div className="lesson-chips" lang="nl">
        {src.tomorrow.slice(0, 8).map((k) => (
          <span key={k} className="lesson-chip">
            {k}
          </span>
        ))}
        {src.tomorrow.length > 8 ? (
          <span className="lesson-chip">+{src.tomorrow.length - 8}</span>
        ) : null}
      </div>
    </section>
  ) : null;
}
