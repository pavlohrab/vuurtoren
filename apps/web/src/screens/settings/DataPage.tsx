/** Settings → Data: where the data is and its backups, then what few people need. */
import { FeedbackSettings } from "../../feedback/FeedbackSheet.js";
import { DataAdvanced } from "./data/DataAdvanced.js";
import { DataSettings } from "./DataSettings.js";

export function DataPage() {
  return (
    <div className="stack settings-stack">
      <DataSettings />
      <FeedbackSettings />
      <DataAdvanced />
    </div>
  );
}
