/**
 * The card for a newer Android app on GitHub (`updates.ts`). Download opens the release page; Not
 * now hides it until the next version.
 */
import { ArrowDownToLine } from "lucide-react";
import { useState } from "react";
import { Button } from "@app/ui";
import {
  type AvailableUpdate,
  checksForUpdates,
  readUpdates,
  writeUpdates,
} from "../../updates.js";
import { APP_VERSION } from "../../version.js";
import "./libraryNotes.css";

export function UpdateCard({
  update: { version, url, notes },
  onDone,
}: {
  update: AvailableUpdate;
  onDone: (card: Element | null) => void;
}) {
  const notNow = (from: Element) => {
    writeUpdates({ ...readUpdates(), dismissed: version });
    onDone(from.closest("aside"));
  };

  return (
    <aside className="lib-card" aria-labelledby="update-card-h">
      <ArrowDownToLine size={18} className="lib-card-icon" aria-hidden />
      <div className="lib-card-text">
        <h2 id="update-card-h" className="lib-card-title">
          Vuurtoren {version} is out.
        </h2>
        <p className="lib-card-hint">You have {APP_VERSION}.</p>
        {notes.length > 0 ? (
          <ul className="lib-card-news" aria-label="What’s new">
            {notes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="lib-card-actions">
        <a
          className="k-btn k-btn--primary"
          href={url}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => notNow(e.currentTarget)}
        >
          Download
        </a>
        <Button variant="ghost" onClick={(e) => notNow(e.currentTarget)}>
          Not now
        </Button>
      </div>
    </aside>
  );
}

/** Settings: the check can be turned off (only where it runs). */
export function UpdateSetting() {
  const [off, setOff] = useState(() => readUpdates().off === true);
  if (!checksForUpdates()) return null;
  return (
    <label className="settings-check">
      <input
        type="checkbox"
        checked={!off}
        onChange={(e) => {
          writeUpdates({ ...readUpdates(), off: !e.target.checked });
          setOff(!e.target.checked);
        }}
      />
      <span>
        Tell me about new versions
        <small>Once a day the app asks GitHub for the newest version.</small>
      </span>
    </label>
  );
}
