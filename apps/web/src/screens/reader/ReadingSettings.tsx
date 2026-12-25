import { type ReactNode, useId, useState } from "react";
import { Popover, Select, Sheet, Slider, Switch } from "@app/ui";
import {
  ENGLISH_VISIBILITY,
  LEADINGS,
  MARGINS,
  PAGE_MODES,
  READING_THEMES,
  type ReaderPrefs,
  TEXT_SIZES,
  TURN_STYLES,
} from "./readerPrefs.js";
import { hasVolumeKeys } from "../../platform/volumeKeys.js";
import { useIsComputer } from "../../shell/isComputer.js";

const FONT_LABEL: Record<ReaderPrefs["font"], string> = {
  literata: "Literata",
  inter: "Inter",
  atkinson: "Atkinson",
};
const THEME_LABEL: Record<ReaderPrefs["theme"], string> = {
  app: "App",
  paper: "Paper",
  sepia: "Sepia",
  night: "Night",
};
const LEADING_LABEL: Record<ReaderPrefs["leading"], string> = {
  compact: "Compact",
  normal: "Normal",
  relaxed: "Relaxed",
};
const ENGLISH_LABEL: Record<ReaderPrefs["english"], string> = {
  always: "Always",
  hard: "Hard sentences",
  tap: "Tap to show",
};
const MARGIN_LABEL: Record<ReaderPrefs["margins"], string> = {
  narrow: "Narrow",
  normal: "Normal",
  wide: "Wide",
};
const PAGES_LABEL: Record<ReaderPrefs["pages"], string> = {
  turn: "Book",
  scroll: "Scroll",
};
const TURN_OPTIONS = TURN_STYLES.map((value) => ({
  value,
  label: { paper: "Paper", follow: "Slide", fade: "Fade", none: "None" }[value],
}));

/** One row of mutually exclusive choices (radio semantics, segmented look). */
function Choice<T extends string>({
  label,
  value,
  options,
  labels,
  onChange,
  swatch,
}: {
  label: string;
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (v: T) => void;
  swatch?: boolean;
}) {
  return (
    <div className="aa-line" role="radiogroup" aria-label={label}>
      <span className="aa-label">{label}</span>
      <div className="aa-seg">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={value === o}
            className="aa-opt"
            {...(swatch ? { "data-swatch": o } : {})}
            {...(label === "Font" ? { "data-font": o } : {})}
            onClick={() => onChange(o)}
          >
            {labels[o]}
          </button>
        ))}
      </div>
    </div>
  );
}

const NEW_WORD_OPTIONS = [
  { value: "auto", label: "Auto" },
  ...[0, 1, 2, 3, 4, 5, 6, 8].map((n) => ({ value: String(n), label: String(n) })),
];

/** An on/off setting. The whole row turns it, and the hint describes it. */
function Toggle({
  label,
  hint,
  on,
  onToggle,
}: {
  label: string;
  hint?: string;
  on: boolean;
  onToggle: () => void;
}) {
  const hintId = useId();
  return (
    <label className="aa-line">
      <span className="aa-line-text">
        <span className="aa-label k-control-label">{label}</span>
        {hint ? (
          // Out of the switch's name, and still its description.
          <span id={hintId} className="aa-line-hint" aria-hidden>
            {hint}
          </span>
        ) : null}
      </span>
      <Switch
        checked={on}
        onCheckedChange={onToggle}
        {...(hint ? { "aria-describedby": hintId } : {})}
      />
    </label>
  );
}

/** A choice from a longer list, named by its row. */
function Pick({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <div className="aa-line">
      <span id={id} className="aa-label">
        {label}
      </span>
      <Select aria-labelledby={id} value={value} onValueChange={onChange} options={options} />
    </div>
  );
}

/** What the reading-help half of the popover offers in the current mode. */
export interface ModeSettings {
  mode: "read" | "cloze" | "gloss" | "side";
  /** Gloss: the Help while reading dial (0–100) and its current label. */
  help?: {
    value: number;
    label: string;
    onChange: (v: number) => void;
    onCommit: (v: number) => void;
  };
  /** Gloss: also show blanks (only offered when the page has some). */
  blanks?: { on: boolean; onToggle: () => void };
  newWords: { value: string; onChange: (v: string) => void };
  marks: { on: boolean; onToggle: () => void };
}

const MODE_TITLE: Record<ModeSettings["mode"], string> = {
  read: "Read mode",
  cloze: "Cloze mode",
  gloss: "Gloss mode",
  side: "Side by side",
};

/**
 * The reader's "Aa" popover: the current mode's reading help (translations, blanks, hints, the
 * word budget, grammar marks), then the reading comforts (size, spacing, width, font, theme).
 */
export function ReadingSettings({
  prefs,
  onChange,
  settings,
}: {
  prefs: ReaderPrefs;
  onChange: (patch: Partial<ReaderPrefs>) => void;
  settings: ModeSettings;
}) {
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  const computer = useIsComputer(false);
  const [open, setOpen] = useState(false);
  const section = (title: string, children: ReactNode) => (
    <section className="aa-section" aria-label={title}>
      <h2 className="aa-heading">{title}</h2>
      {children}
    </section>
  );
  const trigger = (
    <button
      type="button"
      className="rbar-btn"
      aria-label="Reading settings"
      title="Reading settings"
      {...(computer
        ? {}
        : { "aria-haspopup": "dialog", "aria-expanded": open, onClick: () => setOpen(!open) })}
    >
      <span className="aa-glyph" aria-hidden>
        Aa
      </span>
    </button>
  );
  const body = (
    <div className="aa-body" data-look="0.5">
      {section(
        MODE_TITLE[settings.mode],
        <>
          {settings.help ? (
            <div className="aa-line">
              <span className="aa-label">Help while reading</span>
              <span className="aa-slide">
                <span className="aa-end" aria-hidden>
                  Fewer
                </span>
                <Slider
                  aria-label="Help while reading"
                  value={settings.help.value}
                  onValueChange={settings.help.onChange}
                  onValueCommit={settings.help.onCommit}
                />
                <span className="aa-end" aria-hidden>
                  More
                </span>
                {/* The level's name, for a screen reader. */}
                <span className="k-sr" role="status">
                  {settings.help.label}
                </span>
              </span>
            </div>
          ) : null}
          {settings.blanks ? (
            <Toggle label="Blanks" on={settings.blanks.on} onToggle={settings.blanks.onToggle} />
          ) : null}
          {settings.mode === "side" ? (
            <Choice
              label="English"
              value={prefs.english}
              options={ENGLISH_VISIBILITY}
              labels={ENGLISH_LABEL}
              onChange={(english) => onChange({ english })}
            />
          ) : null}
          {settings.mode === "cloze" ? (
            <Toggle
              label="English above a blank"
              hint="Press ? in a blank to see its first letter."
              on={prefs.clozeMeaning}
              onToggle={() => onChange({ clozeMeaning: !prefs.clozeMeaning })}
            />
          ) : null}
          <Pick
            label="New words to learn per 150 words"
            value={settings.newWords.value}
            onChange={settings.newWords.onChange}
            options={NEW_WORD_OPTIONS}
          />
          <Toggle label="Grammar marks" on={settings.marks.on} onToggle={settings.marks.onToggle} />
        </>,
      )}
      {section(
        "Text",
        <>
          <div className="aa-line">
            <span className="aa-label">Text size</span>
            <div className="aa-size">
              <button
                type="button"
                className="aa-opt"
                aria-label="Smaller text"
                disabled={prefs.size <= 0}
                onClick={() => onChange({ size: prefs.size - 1 })}
              >
                A−
              </button>
              <span
                className="aa-size-dots"
                role="status"
                aria-label={`Size ${prefs.size + 1} of 5`}
              >
                {TEXT_SIZES.map((_, k) => (
                  <span key={k} data-on={k <= prefs.size} />
                ))}
              </span>
              <button
                type="button"
                className="aa-opt"
                aria-label="Larger text"
                disabled={prefs.size >= TEXT_SIZES.length - 1}
                onClick={() => onChange({ size: prefs.size + 1 })}
              >
                A+
              </button>
            </div>
          </div>
          <Choice
            label="Line spacing"
            value={prefs.leading}
            options={Object.keys(LEADINGS) as ReaderPrefs["leading"][]}
            labels={LEADING_LABEL}
            onChange={(leading) => onChange({ leading })}
          />
          <Choice
            label="Margins"
            value={prefs.margins}
            options={MARGINS}
            labels={MARGIN_LABEL}
            onChange={(margins) => onChange({ margins })}
          />
          <Choice
            label="Font"
            value={prefs.font}
            options={["literata", "inter", "atkinson"] as const}
            labels={FONT_LABEL}
            onChange={(font) => onChange({ font })}
          />
          <Choice
            label="Theme"
            value={prefs.theme}
            options={READING_THEMES}
            labels={THEME_LABEL}
            onChange={(theme) => onChange({ theme })}
            swatch
          />
          {computer ? <p className="aa-hint">{mod} + / − changes the size while reading.</p> : null}
        </>,
      )}
      {section(
        "Pages",
        <>
          <Choice
            label="Pages"
            value={prefs.pages}
            options={PAGE_MODES}
            labels={PAGES_LABEL}
            onChange={(pages) => onChange({ pages })}
          />
          {prefs.pages === "turn" ? (
            <>
              <Pick
                label="Page turn"
                value={prefs.turn}
                onChange={(v) => onChange({ turn: v as ReaderPrefs["turn"] })}
                options={TURN_OPTIONS}
              />
              <Toggle
                label="Two pages side by side"
                hint="On a wide screen."
                on={prefs.spread}
                onToggle={() => onChange({ spread: !prefs.spread })}
              />
            </>
          ) : null}
          <Toggle
            label="Justify"
            hint="The lines get straight edges, with hyphens."
            on={prefs.justify}
            onToggle={() => onChange({ justify: !prefs.justify })}
          />
          {prefs.pages === "scroll" ? (
            <Toggle
              label="Fade the other paragraphs"
              on={prefs.highlightParagraph}
              onToggle={() => onChange({ highlightParagraph: !prefs.highlightParagraph })}
            />
          ) : null}
          {/* Book turns a page, Scroll scrolls a screen. */}
          {hasVolumeKeys() ? (
            <Toggle
              label={
                prefs.pages === "scroll" ? "Volume keys scroll the text" : "Volume keys turn pages"
              }
              on={prefs.volumeKeys}
              onToggle={() => onChange({ volumeKeys: !prefs.volumeKeys })}
            />
          ) : null}
        </>,
      )}
    </div>
  );
  return computer ? (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Reading settings"
      className="aa-pop"
      align="end"
      trigger={trigger}
    >
      {body}
    </Popover>
  ) : (
    <>
      {trigger}
      <Sheet
        kind="drag"
        open={open}
        onOpenChange={setOpen}
        label="Reading settings"
        full="calc(100dvh - 56px)"
      >
        {body}
      </Sheet>
    </>
  );
}
