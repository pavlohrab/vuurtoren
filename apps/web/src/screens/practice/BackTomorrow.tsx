/** The words whose practice comes back tomorrow: eight of them, and how many more. */
export function BackTomorrow({ words }: { words: string[] }) {
  const more = words.length - 8;
  return words.length ? (
    <div className="pg-back">
      <h3 className="pg-back-h">Back tomorrow</h3>
      <p>
        <span lang="nl">{words.slice(0, 8).join(", ")}</span>
        {more > 0 ? (
          <>
            {" "}
            <span className="pg-back-more">and {more} more</span>
          </>
        ) : null}
      </p>
    </div>
  ) : null;
}
