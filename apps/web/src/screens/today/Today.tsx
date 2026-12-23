/** Today: the page the app opens on. */
import { PageHeader } from "../../shell/PageHeader.js";
import { NewerSynced } from "../library/NewerSynced.js";
import { TodayStrip } from "../library/TodayStrip.js";

export function Today() {
  return (
    <div className="page">
      <PageHeader title="Today" />
      <TodayStrip />
      <NewerSynced as="note" />
    </div>
  );
}
