/** The list's part of the page, which a computer splits into columns (Task 18). */
import type { ReactNode } from "react";

export function WordsColumns({ children }: { children: ReactNode }) {
  return (
    <section aria-labelledby="wp-words-h">
      <h2 id="wp-words-h" className="k-sr">
        Your words
      </h2>
      {children}
    </section>
  );
}
