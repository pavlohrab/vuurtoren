/** Under the list of Settings: the theme, the links out of the app, and its version. */
import { ExternalLink } from "lucide-react";
import { useId } from "react";
import { RowLink, SectionHead, SettingRow } from "@app/ui";
import { FeedbackRow } from "../../feedback/FeedbackSheet.js";
import { PRIVACY_URL, SUPPORT_URL } from "../../support.js";
import { type ThemeChoice, useTheme } from "../../theme.js";
import { APP_VERSION } from "../../version.js";
import { Segment } from "./Segment.js";

const THEMES: readonly { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const out = <ExternalLink size={16} aria-hidden />;

export function ThisApp() {
  const [theme, setTheme] = useTheme();
  const head = useId();
  const themeName = useId();
  return (
    <section className="settings-app" aria-labelledby={head}>
      <SectionHead id={head} title="This app" />
      <ul className="k-list">
        <li data-setting="theme">
          <SettingRow
            label={<span id={themeName}>Theme</span>}
            control={
              <Segment
                aria-labelledby={themeName}
                options={THEMES}
                value={theme}
                onValueChange={setTheme}
              />
            }
          />
        </li>
        <FeedbackRow />
        <li>
          <RowLink
            label="Support Vuurtoren"
            end={out}
            link={<a href={SUPPORT_URL} target="_blank" rel="noreferrer" />}
          />
        </li>
        <li>
          <RowLink
            label="Privacy"
            end={out}
            link={<a href={PRIVACY_URL} target="_blank" rel="noreferrer" />}
          />
        </li>
        {/* The intro's row stands here (plan 6, Task 4). */}
      </ul>
      <p className="k-hint settings-version">Vuurtoren {APP_VERSION}</p>
    </section>
  );
}
