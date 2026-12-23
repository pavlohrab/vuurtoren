/** The open text or the next story. It shows the card of the old Today until Task 14. */
import { ContinueCard } from "../library/TodayStrip.js";

export function ContinueReading({ quiet }: { quiet: boolean }) {
  return (
    <section className="td-reading" aria-label="Continue reading">
      <ContinueCard quiet={quiet} />
    </section>
  );
}
