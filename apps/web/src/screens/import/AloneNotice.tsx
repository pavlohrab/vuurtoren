import { Link } from "@tanstack/react-router";
import { NoticeLine, RowLink } from "@app/ui";
import type { useBrowserAppState } from "../../platform/canAddTexts.js";
import { DOWNLOAD_URL } from "../../platform/demoSite.js";
import {
  ADD_TEXTS_ELSEWHERE,
  ADD_TEXTS_IN_DESKTOP,
  NO_LANGUAGE_SERVER_SAID,
} from "../../services/errors.js";

/** What `Add text` points to for why it is off. */
export const NOTICE_ID = "add-notice";

/** Both ways are on this page of Your devices: a pairing code, or a username and password. */
const DEVICES = { section: "devices", page: "pair" } as never;

/**
 * Why a new text can't be prepared here: the browser app, a phone alone, or a
 * server or computer that can't be reached. Nothing when it can.
 */
export function AloneNotice({
  browser,
  noServer,
  needsServer,
  trouble,
}: {
  browser: ReturnType<typeof useBrowserAppState>;
  noServer: boolean;
  needsServer: boolean;
  trouble: string | null;
}) {
  if (browser === "alone" || browser === "server")
    return (
      <div className="k-hint import-needs-server" role="note">
        {browser === "alone" ? ADD_TEXTS_ELSEWHERE : ADD_TEXTS_IN_DESKTOP}{" "}
        <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer">
          Download the desktop app
        </a>
      </div>
    );
  if (noServer)
    return (
      <div className="import-alone">
        <div id={NOTICE_ID}>
          <NoticeLine>
            Your phone needs your computer or a server to read new texts. Stories, news and practice
            work without one.
          </NoticeLine>
        </div>
        <ul className="k-list">
          <li>
            <RowLink
              label="Connect your computer"
              line="With a pairing code, in Your devices."
              go="angle"
              link={<Link to="/settings" search={DEVICES} />}
            />
          </li>
          <li>
            <RowLink
              label="Use your own server"
              line="With a username and password, in Your devices."
              go="angle"
              link={<Link to="/settings" search={DEVICES} />}
            />
          </li>
        </ul>
      </div>
    );
  const said = needsServer ? NO_LANGUAGE_SERVER_SAID : trouble;
  return said === null ? null : (
    <div id={NOTICE_ID} className="k-hint import-needs-server" role="note">
      {said}
    </div>
  );
}
