/**
 * Settings: a list of pages, and the pages, each saving itself a moment after a change. A phone
 * shows the list, with This app under it, or a page. A computer has the list with the page beside
 * it, and This app is the last of its pages.
 * Which page has which setting, and what older links open, is in places.ts.
 */
import { Link, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  BookOpen,
  Database,
  Languages,
  RefreshCw,
  Settings,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import { PageHead, PageSheet, RowLink } from "@app/ui";
import { useIsComputer } from "../../shell/isComputer.js";
import { UpLink } from "../../shell/UpLink.js";
import { AIPage } from "./AIPage.js";
import { CardsPage } from "./CardsPage.js";
import { DataPage } from "./DataPage.js";
import { DevicesPage } from "./DevicesPage.js";
import { OpenFold } from "./Fold.js";
import { isFold, PAGE_NAMES, type SettingsSection, settingsAddress } from "./places.js";
import { ReadingPage } from "./ReadingPage.js";
import { ThisApp } from "./ThisApp.js";
import { useWordsPlace } from "./useWordsPlace.js";
import "./settings.css";

const CARDS_LINE = {
  vuurtoren: "Your cards, the minutes a day, and deck files.",
  anki: "Your cards and deck files.",
};

/** The list, in its order. Cards and new words has a line for where the words are (CARDS_LINE). */
const PAGES: {
  id: SettingsSection;
  line?: string;
  /** The line in the page's own head, under its title. */
  head?: string;
  icon: ReactNode;
  page: ReactNode;
}[] = [
  { id: "words", icon: <Languages size={18} />, page: <CardsPage /> },
  {
    id: "reading",
    line: "Help while you read, the voice, and the dictionary.",
    icon: <BookOpen size={18} />,
    page: <ReadingPage />,
  },
  {
    id: "devices",
    line: "Your phone and your computer, with the same words and texts.",
    icon: <RefreshCw size={18} />,
    // It draws its head itself: its own pages have another one.
    page: null,
  },
  {
    id: "ai",
    line: "Stories, Talk and easier pages, with your own AI key.",
    head: "Stories, Talk and easier pages use your own AI key. Reading and practice work without it.",
    icon: <Sparkles size={18} />,
    page: <AIPage />,
  },
  {
    id: "data",
    line: "Where your data is stored, and backups.",
    icon: <Database size={18} />,
    page: <DataPage />,
  },
  // A phone has it under the list.
  { id: "app", icon: <Settings size={18} />, page: <ThisApp page /> },
];

/** The frame of a page: its head, on a phone with Settings as the way back, and its parts. */
function SettingsPage({
  title,
  line,
  children,
}: {
  title: string;
  line?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="settings-panel">
      <SettingsHead title={title} line={line} />
      {children}
    </div>
  );
}

function SettingsHead({ title, line }: { title: string; line?: string | undefined }) {
  const computer = useIsComputer(false);
  // On a computer it stands beside the list, under the sheet of Settings.
  if (computer) return <PageHead title={title} line={line} />;
  return (
    <PageSheet
      title={title}
      line={line}
      back={
        <UpLink to="/settings" className="settings-back">
          <ArrowLeft size={16} aria-hidden /> Settings
        </UpLink>
      }
    />
  );
}

function SettingsList({ current }: { current: SettingsSection | null }) {
  const words = useWordsPlace();
  const computer = useIsComputer(false);
  return (
    <nav className="settings-nav" aria-label="Settings sections">
      <ul className="k-list">
        {PAGES.filter((p) => computer || p.id !== "app").map((p) => (
          <li key={p.id}>
            <RowLink
              icon={p.icon}
              label={PAGE_NAMES[p.id]}
              // A line's room is kept until it is known which one it is.
              line={computer ? undefined : (p.line ?? (words ? CARDS_LINE[words] : "\u00a0"))}
              {...(computer ? { end: null } : { go: "angle" })}
              link={
                <Link
                  to="/settings"
                  search={{ section: p.id }}
                  aria-current={p.id === current ? "page" : undefined}
                />
              }
            />
          </li>
        ))}
        {/* The gallery of a test build (router.tsx): a phone has no address bar to open it with. */}
        {import.meta.env.VITE_ELEMENTS === "1" ? (
          <li>
            <RowLink label="Elements" go="angle" link={<Link to={"/elements" as "/"} />} />
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

export function SettingsScreen() {
  const search: { section?: string; fold?: string; page?: string } = useSearch({
    from: "/settings",
  });
  const computer = useIsComputer(false);
  const address = search.section ? settingsAddress(search.section) : null;
  const fold = isFold(search.fold) ? search.fold : (address?.fold ?? null);
  // A computer always shows a page beside the list.
  const named = address?.section === "app" && !computer ? null : address?.section;
  const section = named ?? (computer ? "words" : null);
  const chosen = PAGES.find((p) => p.id === section);
  const page = chosen ? (
    <OpenFold value={fold}>
      {chosen.id === "devices" ? (
        <div className="settings-panel" key={chosen.id}>
          <DevicesPage
            sub={search.page}
            head={(line) => <SettingsHead title={PAGE_NAMES.devices} line={line} />}
          />
        </div>
      ) : (
        <SettingsPage key={chosen.id} title={PAGE_NAMES[chosen.id]} line={chosen.head}>
          {chosen.page}
        </SettingsPage>
      )}
    </OpenFold>
  ) : null;
  if (!computer)
    return (
      <div className="page page--list settings-page" data-look="0.5">
        {page ?? (
          <>
            <PageSheet title="Settings" />
            <SettingsList current={null} />
            <ThisApp />
          </>
        )}
      </div>
    );
  return (
    <div className="page settings-page" data-look="0.5">
      {/* The page's own title is the h1. */}
      <PageSheet title="Settings" titleAs="p">
        <div className="settings-layout">
          <SettingsList current={section} />
          {page}
        </div>
      </PageSheet>
    </div>
  );
}
