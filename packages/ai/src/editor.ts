/**
 * "Check the Dutch" (AI3, feedback-follow-up.md "Full Dutch editorial prompt"): a second call in
 * which an editor returns exact replacements for a story draft. Edits are applied only when
 * their quoted original occurs exactly once in the draft and they don't overlap; everything is
 * matched against the original draft, in one pass.
 */
import { extractJson } from "./json.js";
import { asString } from "./util.js";

export interface EditorInput {
  format: string;
  level: string;
  practiceWords: string[];
  grammar?: string;
  localChecks: string[];
  draft: string;
  /** Extra rules for this run, added at the end under "## Also". */
  extra?: string;
}

export interface EditorEdit {
  original: string;
  replacement: string;
  reason: string;
}

export interface EditorAnswer {
  status: "pass" | "edit" | "rewrite_needed";
  edits: EditorEdit[];
  /** What the editor couldn't fix with edits (`remaining_issues`), for a rewrite. */
  issues: string[];
}

const EDITOR_RULES = `You are a Dutch-language editor reviewing a reading text for an adult
learner. Keep the author's story, voice, and difficulty. Make the
smallest edits that help the learner read natural, correct Dutch.

## What to check

Grammar
Correct clear errors in word order, agreement, articles, verb forms,
and separable verbs. Check the form used in this sentence. For example,
"Ze probeert de afspraak te verzetten" is correct, as is
"Ze probeert hem op te bellen."

Natural Dutch
Fix expressions that sound translated, awkward word combinations,
and wording that would be out of place in this setting. Keep valid
regional Dutch and deliberate informal speech. Preserve short answers
when the reader already has the context. Leave good sentences alone.

Practice words and grammar
Check that each practice word is used in the intended sense, if given.
If a word is missing or used in the wrong sense, add or replace a
sentence where the word fits what is happening. When a grammar point
was requested, check that the construction actually appears and that
it is used correctly.

Clarity
Check that the reader can follow who is speaking and why one event
leads to the next.

Level
Prefer familiar words and constructions. If a phrase needs fixing,
keep the natural Dutch expression and simplify what surrounds it.
Treat local readability flags as things to inspect in context.

## What to return

Return one JSON object.

Use "pass" when the draft reads well as written.
Use "edit" when specific replacements will fix the issues.
Use "rewrite_needed" when fixing the problem would require changing
the structure, facts, or several connected parts of the text.

For each edit, copy the original passage exactly, including
punctuation. Quote enough surrounding text to identify one unique
place in the draft. Return a replacement that can be inserted there
as written. Keep replacements separate and avoid overlapping edits.
Give one short reason for each change.

{
  "status": "pass | edit | rewrite_needed",
  "edits": [
    {
      "original": "exact text from the draft",
      "replacement": "corrected Dutch",
      "reason": "short explanation of the issue"
    }
  ],
  "remaining_issues": []
}`;

/** The editor's system prompt: its rules (the same every time) and this draft's review input. */
export function buildEditorPrompt(i: EditorInput): string {
  return [
    EDITOR_RULES,
    "",
    "<review_input>",
    `Format: ${i.format}`,
    `Learner level or vocabulary estimate: ${i.level}`,
    `Practice words: ${i.practiceWords.join(", ")}`,
    `Requested grammar, if any: ${i.grammar ?? ""}`,
    `Local checks: ${i.localChecks.join("; ")}`,
    "Draft:",
    i.draft,
    "</review_input>",
    ...(i.extra ? ["", "## Also", i.extra] : []),
  ].join("\n");
}

/** The editor's JSON, or null when it isn't one. */
export function parseEditorAnswer(text: string): EditorAnswer | null {
  const j = extractJson(text);
  if (!j) return null;
  const status = asString(j["status"]);
  if (status !== "pass" && status !== "edit" && status !== "rewrite_needed") return null;
  const edits = Array.isArray(j["edits"])
    ? j["edits"].flatMap((e): EditorEdit[] => {
        if (!e || typeof e !== "object") return [];
        const r = e as Record<string, unknown>;
        const original = typeof r["original"] === "string" ? r["original"] : "";
        const replacement = typeof r["replacement"] === "string" ? r["replacement"] : "";
        return original ? [{ original, replacement, reason: asString(r["reason"]) }] : [];
      })
    : [];
  const issues = Array.isArray(j["remaining_issues"])
    ? j["remaining_issues"].flatMap((x) => (typeof x === "string" && x.trim() ? [x.trim()] : []))
    : [];
  return { status, edits, issues };
}

const occurrences = (text: string, part: string) => {
  let n = 0;
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) n++;
  return n;
};

/**
 * Apply the edits whose original occurs exactly once in `draft` and doesn't overlap another
 * accepted edit, all against the original draft. Returns the new text and the edits applied.
 */
export function applyEdits(
  draft: string,
  edits: readonly EditorEdit[],
): { text: string; applied: EditorEdit[] } {
  const placed: { at: number; end: number; edit: EditorEdit }[] = [];
  for (const edit of edits) {
    if (!edit.original || occurrences(draft, edit.original) !== 1) continue;
    const at = draft.indexOf(edit.original);
    const end = at + edit.original.length;
    if (placed.some((p) => at < p.end && p.at < end)) continue;
    placed.push({ at, end, edit });
  }
  placed.sort((a, b) => a.at - b.at);
  let text = "";
  let from = 0;
  for (const p of placed) {
    text += draft.slice(from, p.at) + p.edit.replacement;
    from = p.end;
  }
  return { text: text + draft.slice(from), applied: placed.map((p) => p.edit) };
}
