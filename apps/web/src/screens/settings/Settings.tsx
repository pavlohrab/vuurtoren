/**
 * Settings: five pages with a sub-nav on the left (a list on phones), each saving itself a
 * moment after a change. Old section names in links still open their new home.
 */
import { Link, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Database,
  Languages,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import { useNativeMode } from "@app/ui";
import { PageHeader } from "../../shell/PageHeader.js";
import { UpLink } from "../../shell/UpLink.js";
import { AIPage } from "./AIPage.js";
import { CardsPage } from "./CardsPage.js";
import { DataPage } from "./DataPage.js";
import { DevicesPage } from "./DevicesPage.js";
import { ReadingPage } from "./ReadingPage.js";
import "./settings.css";

type SectionId = "words" | "reading" | "devices" | "ai" | "data";

type Section = {
  id: SectionId;
  label: string;
  hint: string;
  /** The line with words in Anki, where it names less. */
  ankiHint?: string;
  icon: ReactNode;
};

const SECTIONS: Section[] = [
  {
    id: "words",
    label: "Cards and new words",
    hint: "Your cards, the minutes a day, and deck files.",
    ankiHint: "Your cards and deck files.",
    icon: <Languages size={18} />,
  },
  {
    id: "reading",
    label: "Reading",
    hint: "Help while you read, the voice, and the dictionary.",
    icon: <BookOpen size={18} />,
  },
  {
    id: "devices",
    label: "Your devices",
    hint: "Your phone and your computer, with the same words and texts.",
    icon: <RefreshCw size={18} />,
  },
  {
    id: "ai",
    label: "AI settings",
    hint: "Stories, Talk and easier pages, with your own AI key.",
    icon: <Sparkles size={18} />,
  },
  {
    id: "data",
    label: "Data",
    hint: "Backups and server addresses.",
    icon: <Database size={18} />,
  },
];

/** Section names in older links and bookmarks, and where they live now. */
const OLD_SECTIONS: Record<string, SectionId> = {
  language: "words",
  sync: "devices",
  account: "data",
  advanced: "data",
};

function sectionOf(v: string | undefined): SectionId | null {
  if (!v) return null;
  if (SECTIONS.some((s) => s.id === v)) return v as SectionId;
  return OLD_SECTIONS[v] ?? null;
}

/** Settings: a section list and the chosen section. */
export function SettingsScreen() {
  const { section: raw }: { section?: string } = useSearch({ from: "/settings" });
  const chosen = sectionOf(raw);
  // Wide screens always show a section; phones show the list until one is picked.
  const section = chosen ?? "words";
  const meta = SECTIONS.find((s) => s.id === section)!;
  // Native mode has no Anki connection: Move to Anki and deck files live in Cards and new words.
  const native = useNativeMode();
  const hintOf = (s: Section) => (native ? s.hint : (s.ankiHint ?? s.hint));
  return (
    <div className="page page--list settings-page" data-picked={chosen ? "" : undefined}>
      <PageHeader title="Settings" />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <Link
              key={s.id}
              to="/settings"
              search={{ section: s.id }}
              className="settings-nav-item"
              aria-current={s.id === section ? "page" : undefined}
            >
              <span className="settings-nav-icon" aria-hidden>
                {s.icon}
              </span>
              <span className="settings-nav-text">
                {s.label}
                <small>{hintOf(s)}</small>
              </span>
              <ChevronRight size={16} className="settings-nav-go" aria-hidden />
            </Link>
          ))}
        </nav>
        <section className="settings-panel" aria-labelledby="settings-section-h">
          <UpLink to="/settings" className="settings-back">
            <ArrowLeft size={16} aria-hidden /> All settings
          </UpLink>
          <header className="settings-panel-head">
            <h2 id="settings-section-h">{meta.label}</h2>
            <p className="k-hint">{hintOf(meta)}</p>
          </header>
          {section === "words" ? (
            <CardsPage />
          ) : section === "reading" ? (
            <ReadingPage />
          ) : section === "ai" ? (
            <AIPage />
          ) : section === "devices" ? (
            <DevicesPage />
          ) : (
            <DataPage />
          )}
        </section>
      </div>
      {/* The gallery of a test build (router.tsx): a phone has no address bar to open it with. */}
      {import.meta.env.VITE_ELEMENTS === "1" ? (
        <Link to={"/elements" as "/"} className="k-link">
          Elements
        </Link>
      ) : null}
    </div>
  );
}
