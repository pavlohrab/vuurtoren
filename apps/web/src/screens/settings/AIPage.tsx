/** Settings → AI settings: the provider and its key, then Use with Claude. */
import { AISettings } from "./AISettings.js";
import { ClaudeCodeSettings } from "./ClaudeCodeSettings.js";

export function AIPage() {
  return (
    <div className="stack settings-stack">
      <AISettings />
      <ClaudeCodeSettings />
    </div>
  );
}
