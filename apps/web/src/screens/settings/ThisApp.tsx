/** This app, a page of Settings on a computer and under the list on a phone: the theme, the links out of the app, and its version. */
import { ExternalLink } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef } from "react";
import { Button, RowLink, SectionHead, SettingRow } from "@app/ui";
import { FeedbackRow } from "../../feedback/FeedbackSheet.js";
import { PRIVACY_URL, SUPPORT_URL } from "../../support.js";
import { type ThemeChoice, useTheme } from "../../theme.js";
import { APP_VERSION } from "../../version.js";
import { PAGE_NAMES } from "./places.js";
import { Segment } from "./Segment.js";

const THEMES: readonly { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const NAME = PAGE_NAMES.app;

const out = <ExternalLink size={16} aria-hidden />;

/** `page`: it is a page, whose head has the name. */
export function ThisApp({ page = false }: { page?: boolean }) {
  const [theme, setTheme] = useTheme();
  const head = useId();
  const themeName = useId();
  return (
    <section
      className="settings-app"
      {...(page ? { "aria-label": NAME } : { "aria-labelledby": head })}
    >
      {page ? null : <SectionHead id={head} title={NAME} />}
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
        <IntroRow />
      </ul>
      <p className="k-hint settings-version">Vuurtoren {APP_VERSION}</p>
    </section>
  );
}

/** The intro was opened with the button here, which gets the focus when the page is back. */
let introOpened = false;

function IntroRow() {
  const navigate = useNavigate();
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (introOpened) button.current?.focus();
    introOpened = false;
  }, []);
  return (
    <li>
      <SettingRow
        label="The intro"
        line="It tells the story of the lighthouses."
        control={
          <Button
            ref={button}
            onClick={() => {
              introOpened = true;
              void navigate({ to: "/intro", search: { from: "settings" } });
            }}
          >
            Show the intro
          </Button>
        }
      />
    </li>
  );
}
