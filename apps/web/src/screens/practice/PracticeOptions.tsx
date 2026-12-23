import { Check, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import type { Skill } from "@app/core";
import { SIZES, SKILLS } from "../practiceOptions.js";
import { PracticeFeelSettings } from "../settings/PracticeFeelSettings.js";

/** A toggle chip: selected is filled with a check, disabled is muted and announced as such. */
function OptionChip({
  pressed,
  disabled = false,
  title,
  onClick,
  children,
}: {
  pressed: boolean;
  disabled?: boolean;
  title?: string | undefined;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="k-toggle"
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      title={title}
      onClick={disabled ? undefined : onClick}
    >
      {pressed ? <Check size={14} aria-hidden /> : null}
      {children}
    </button>
  );
}

/** One line on the chosen options, shown next to the closed "Options". */
function optionsSummary(skills: Skill[], size: number, ai: boolean): string {
  const names =
    skills.length === SKILLS.length
      ? "All skills"
      : SKILLS.filter((s) => skills.includes(s.skill))
          .map((s) => s.label)
          .join(", ");
  return [names, `${size} words`, ...(ai ? ["AI sentences"] : [])].join(" · ");
}

interface PracticeOptionsProps {
  wide: boolean;
  effective: Skill[];
  size: number;
  aiReady: boolean;
  aiFill: boolean;
  skills: Skill[];
  noVoice: boolean;
  toggle: (s: Skill) => void;
  setSize: (n: number) => void;
  setAIFill: (on: boolean) => void;
}

export function PracticeOptions({
  wide,
  effective,
  size,
  aiReady,
  aiFill,
  skills,
  noVoice,
  toggle,
  setSize,
  setAIFill,
}: PracticeOptionsProps) {
  return (
    <details className="k-disclosure practice-more" open={wide || undefined}>
      <summary>
        <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
        Practice options
        <span className="k-disclosure-hint">
          {optionsSummary(effective, size, aiReady && aiFill)}
        </span>
      </summary>
      <div className="k-disclosure-body practice-form">
        <fieldset className="practice-group">
          <legend className="k-label">Exercises</legend>
          <div className="practice-options">
            {SKILLS.map(({ skill, long }) => {
              const blocked = skill === "listening" && noVoice;
              return (
                <OptionChip
                  key={skill}
                  pressed={!blocked && skills.includes(skill)}
                  disabled={blocked}
                  title={blocked ? "No Dutch voice is available in this browser" : undefined}
                  onClick={() => toggle(skill)}
                >
                  {long}
                </OptionChip>
              );
            })}
          </div>
          {/* Why Listening is off, right beside it. */}
          {noVoice ? (
            <p className="k-hint practice-note" role="note">
              Listening needs a Dutch voice. Add one in your system&rsquo;s settings.
            </p>
          ) : null}
        </fieldset>

        <fieldset className="practice-group">
          <legend className="k-label">Session length</legend>
          <div className="practice-options">
            {SIZES.map((n) => (
              <OptionChip key={n} pressed={size === n} onClick={() => setSize(n)}>
                {n} words
              </OptionChip>
            ))}
          </div>
        </fieldset>

        {aiReady ? (
          <fieldset className="practice-group">
            <legend className="k-label">Extra sentences</legend>
            <label className="row" style={{ gap: 8 }}>
              <input
                type="checkbox"
                checked={aiFill}
                onChange={(e) => setAIFill(e.target.checked)}
              />
              Use AI for extra practice sentences
            </label>
          </fieldset>
        ) : null}
        {/* How Practice reacts: the same switches as Settings → Cards and new words → Practice. */}
        <PracticeFeelSettings title="Sound and animation" />
      </div>
    </details>
  );
}
