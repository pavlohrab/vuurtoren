import { Link } from "@tanstack/react-router";
import { DOWNLOAD_URL } from "../../platform/demoSite.js";
import { ADD_TEXTS_ELSEWHERE, NO_LANGUAGE_SERVER_SAID } from "../../services/errors.js";

/**
 * Why a new text can't be prepared here: the browser app without a server, a phone alone, or a
 * server or computer that can't be reached. Nothing when it can.
 */
export function AloneNotice({
  alone,
  noServer,
  needsServer,
  trouble,
}: {
  alone: boolean;
  noServer: boolean;
  needsServer: boolean;
  trouble: string | null;
}) {
  return alone ? (
    <div className="k-hint import-needs-server" role="note">
      {ADD_TEXTS_ELSEWHERE}{" "}
      <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer">
        Download the desktop app
      </a>
    </div>
  ) : noServer ? (
    <div className="k-hint import-needs-server" role="note">
      Your phone needs a computer or a server to read new texts.{" "}
      <Link to="/settings" search={{ section: "devices" }}>
        Connect your server
      </Link>
      , or add the text on your computer: it comes here when you sync.
    </div>
  ) : needsServer ? (
    <div className="k-hint import-needs-server" role="note">
      {NO_LANGUAGE_SERVER_SAID}
    </div>
  ) : trouble !== null ? (
    <div className="k-hint import-needs-server" role="note">
      {trouble}
    </div>
  ) : null;
}
