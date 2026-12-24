/** Settings → Data: backups, then the technical details folded away. */
import { ChevronRight } from "lucide-react";
import { FeedbackSettings } from "../../feedback/FeedbackSheet.js";
import { DataSettings } from "./DataSettings.js";
import { DataAdvanced } from "./data/DataAdvanced.js";

export function DataPage() {
  return (
    <div className="stack settings-stack">
      <DataSettings />
      <FeedbackSettings />
      <details className="k-disclosure">
        <summary>
          <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
          Advanced
          <span className="k-disclosure-hint">Addresses, server status, install the app</span>
        </summary>
        <div className="k-disclosure-body">
          <DataAdvanced />
        </div>
      </details>
    </div>
  );
}
