/** The row under the end of a day in the first week (191). */
import { Link } from "@tanstack/react-router";
import { RowLink } from "@app/ui";
import { LEVEL_ROW } from "../settings/places.js";

export function ChangeLevel() {
  return (
    <div className="ld-under">
      <ul className="k-list">
        <li>
          <RowLink
            label="Change my level"
            link={<Link to="/settings" search={{ section: "words" }} hash={LEVEL_ROW} replace />}
          />
        </li>
      </ul>
    </div>
  );
}
