/** The options of Practice: folded, last on the page. */
import { Link } from "@tanstack/react-router";
import { moving, useFeel } from "../../practice/feel.js";
import { ChevronRight } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { LESSON_SIZES, type Skill } from "@app/core";
import type { Settings } from "../../services/types.js";
import { SettingRow, Switch } from "@app/ui";
import { SavedNote } from "../settings/SavedNote.js";
import { Segment } from "../settings/Segment.js";
import "./practiceOptions.css";

const SIZE_OPTIONS = LESSON_SIZES.map((n) => ({ value: String(n), label: `${n} words` }));

const DUTCH = (word: string) => <span lang="nl">{word}</span>;

const KINDS: { skill: Skill; label: ReactNode; line?: string }[] = [
  {
    skill: "recognition",
    label: "Choose the meaning",
    line: "You see the Dutch word and choose its meaning.",
  },
  {
    skill: "recall",
    label: "Write the Dutch word",
    line: "You see the meaning and write the Dutch word.",
  },
  { skill: "form", label: "Verb and word forms" },
  {
    skill: "gender",
    label: (
      <>
        {DUTCH("de")} or {DUTCH("het")}
      </>
    ),
  },
  { skill: "listening", label: "Listening" },
];

/** A row with its switch. One that is `off` stays in the tab order, with its reason. */
function SwitchRow({
  label,
  line,
  checked,
  off,
  onChange,
}: {
  label: ReactNode;
  line?: string | undefined;
  checked: boolean;
  off: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <SettingRow
      label={label}
      htmlFor={id}
      {...(line ? { line } : {})}
      control={
        <Switch
          id={id}
          checked={checked}
          disabled={off}
          onCheckedChange={onChange}
          {...(line ? { "aria-describedby": `${id}-line` } : {})}
        />
      }
    />
  );
}

interface PracticeOptionsProps {
  /** The skills a lesson asks now. */
  on: Skill[];
  noVoice: boolean;
  toggle: (s: Skill) => void;
  size: number;
  setSize: (n: NonNullable<Settings["lessonSize"]>) => void;
  sizeError: Error | null;
  /** Undefined while it is not known. */
  aiReady: boolean | undefined;
  aiFill: boolean;
  setAIFill: (on: boolean) => void;
}

export function PracticeOptions({
  on,
  noVoice,
  toggle,
  size,
  setSize,
  sizeError,
  aiReady,
  aiFill,
  setAIFill,
}: PracticeOptionsProps) {
  const [open, setOpen] = useState(false);
  const motion = moving(useFeel());
  const name = useId();
  const sizeName = `${name}-size`;
  return (
    <section className="po" data-motion={motion ? "on" : "off"}>
      <button
        type="button"
        className="po-fold"
        aria-expanded={open}
        aria-controls={`${name}-body`}
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronRight size={16} className="po-chevron" aria-hidden />
        Practice options
        <span className="po-meta">These are the exercises a lesson uses.</span>
      </button>
      <div id={`${name}-body`} className="po-body" hidden={!open}>
        <div>
          {KINDS.map(({ skill, label, line }) => {
            const blocked = skill === "listening" && noVoice;
            const checked = on.includes(skill);
            return (
              <SwitchRow
                key={skill}
                label={label}
                line={
                  blocked
                    ? "Listening needs a Dutch voice. Add one in your system\u2019s settings."
                    : line
                }
                checked={checked}
                // The last one that is on can't go off.
                off={blocked || (checked && on.length === 1)}
                onChange={() => toggle(skill)}
              />
            );
          })}
          <SwitchRow
            label="Use AI for extra practice sentences"
            line={
              aiReady === false
                ? "This needs your AI key. Add it in Settings → AI settings."
                : undefined
            }
            checked={aiReady === true && aiFill}
            off={aiReady !== true}
            onChange={setAIFill}
          />
          <div className="po-size">
            <p id={sizeName}>Lesson size</p>
            <Segment
              aria-labelledby={sizeName}
              options={SIZE_OPTIONS}
              value={String(size)}
              onValueChange={(v) => {
                const chosen = LESSON_SIZES.find((n) => String(n) === v);
                if (chosen) setSize(chosen);
              }}
            />
            {sizeError ? <SavedNote status="error" error={sizeError} /> : null}
          </div>
          <p className="po-meta po-line">
            Sound and movement are in{" "}
            <Link to="/settings" search={{ section: "words" }} className="po-link">
              Settings → Cards and new words
            </Link>
            .
          </p>
        </div>
      </div>
    </section>
  );
}
