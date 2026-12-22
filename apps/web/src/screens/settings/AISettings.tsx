import { ChevronRight, CircleCheck } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PRESETS, presetFor, type ProviderId } from "@app/ai";
import { Button, Input, Select, Spinner } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { AISettings as AISettingsData } from "../../services/aiTypes.js";
import { ModelPicker } from "./ModelPicker.js";
import { SavedNote } from "./SavedNote.js";
import { useAutosave } from "./useAutosave.js";
import { errorText } from "../../services/errors.js";
import { topicsReadyChanged } from "../grammar/topicReady.js";

/** Settings → AI settings: provider, model, key (stored on this device only), test and spend note. */
export function AISettings() {
  const services = useServices();
  const qc = useQueryClient();
  const saved = useQuery({ queryKey: ["ai-settings"], queryFn: () => services.getAISettings() });
  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() });
  const usage = useQuery({ queryKey: ["ai-usage"], queryFn: () => services.aiUsage() });
  const [draft, setDraft] = useState<AISettingsData | null>(null);
  const [key, setKey] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [unlockPass, setUnlockPass] = useState("");
  const [testedFor, setTestedFor] = useState<string | null>(null);
  const form = draft ?? saved.data ?? null;

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["ai-settings"] });
    await qc.invalidateQueries({ queryKey: ["ai-status"] });
    await qc.invalidateQueries({ queryKey: ["ai-usage"] });
    // With or without a provider, topics that only AI sentences fill change their Practice button.
    topicsReadyChanged(qc);
  };
  const persist = async () => {
    if (!form) return;
    await services.saveAISettings(form);
    if (key.trim()) {
      await services.saveAIKey(key.trim(), passphrase || undefined);
      setKey("");
      setPassphrase("");
    }
    await refresh();
  };
  // Provider, address, model and note save themselves; the key is saved with its own button.
  const autosave = useAutosave(draft, async (d) => {
    await services.saveAISettings(d);
    await refresh();
  });
  const saveKey = useMutation({ mutationFn: persist });
  const test = useMutation({
    mutationFn: async () => {
      await persist();
      return services.testAI();
    },
    onSettled: () => void refresh(),
  });
  const clear = useMutation({
    mutationFn: async () => {
      await services.clearAIKey();
      await refresh();
    },
  });
  const unlock = useMutation({
    mutationFn: async () => {
      await services.unlockAI(unlockPass);
      setUnlockPass("");
      await refresh();
    },
  });

  if (!form) return null;
  const preset = presetFor(form.provider);
  const st = status.data;
  // "Other" may be a hosted service: its key is optional.
  const takesKey = preset.needsKey || st?.keySaved || preset.id === "custom";
  const set = (patch: Partial<AISettingsData>) => setDraft({ ...form, ...patch });
  const pickProvider = (id: string) => {
    const p = presetFor(id as ProviderId);
    set({ provider: p.id, baseUrl: p.baseUrl, model: p.defaultModel });
  };

  // The test result names what it tested and goes when that changes.
  const testedNow = test.isSuccess && testedFor === `${form.provider}|${form.model}` && !key.trim();
  return (
    <section className="stack" aria-label="AI settings">
      <SavedNote status={autosave.status} error={autosave.error} />
      <div style={{ maxWidth: 320 }}>
        <Select
          label="Provider"
          value={form.provider}
          options={PRESETS.map((p) => ({ value: p.id, label: p.label }))}
          onValueChange={pickProvider}
        />
      </div>
      <p className="k-hint" style={{ margin: 0 }}>
        {preset.note}
      </p>
      {takesKey ? (
        <Input
          label="API key"
          type="password"
          autoComplete="off"
          value={key}
          placeholder={st?.keySaved ? "A key is saved on this device" : ""}
          hint="The key stays on this device."
          onChange={(e) => setKey(e.target.value)}
        />
      ) : null}
      {st?.locked ? (
        <div className="row">
          <Input
            label="Unlock saved key"
            type="password"
            value={unlockPass}
            onChange={(e) => setUnlockPass(e.target.value)}
          />
          <Button onClick={() => unlock.mutate()} disabled={unlock.isPending || !unlockPass}>
            Unlock
          </Button>
        </div>
      ) : null}
      {unlock.isError ? (
        <span role="alert" className="error-text">
          {errorText(unlock.error)}
        </span>
      ) : null}
      <div className="row">
        {key.trim() ? (
          <Button variant="primary" onClick={() => saveKey.mutate()} disabled={saveKey.isPending}>
            Save key
          </Button>
        ) : null}
        <Button
          onClick={() => {
            setTestedFor(`${form.provider}|${form.model}`);
            test.mutate();
          }}
          disabled={test.isPending}
        >
          {test.isPending ? <Spinner label="Testing" /> : null}
          Test connection
        </Button>
      </div>
      {saveKey.isSuccess && !saveKey.isPending && !test.isSuccess ? (
        <p role="status" className="ok-note">
          <CircleCheck size={18} aria-hidden /> Key saved on this device.
        </p>
      ) : null}
      {testedNow ? (
        <p role="status" className="ok-note">
          <CircleCheck size={18} aria-hidden /> Connected to {form.model}.
        </p>
      ) : null}
      {test.isError || saveKey.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(test.error ?? saveKey.error)}
        </p>
      ) : null}
      <ModelPicker
        provider={form.provider}
        baseUrl={form.baseUrl}
        value={form.model}
        keyDraft={key}
        onChange={(model) => set({ model })}
      />
      {/* The rarely changed ones fold away. */}
      <details className="k-disclosure">
        <summary>
          <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
          Advanced
          <span className="k-disclosure-hint">
            Provider address, key passphrase, spending reminder
          </span>
        </summary>
        <div className="k-disclosure-body stack">
          <Input
            label="Address"
            value={form.baseUrl}
            onChange={(e) => set({ baseUrl: e.target.value })}
          />
          {takesKey ? (
            <Input
              label="Key passphrase (optional)"
              type="password"
              autoComplete="off"
              value={passphrase}
              hint="Encrypts the API key on this device. You type it once per session."
              onChange={(e) => setPassphrase(e.target.value)}
            />
          ) : null}
          <Input
            label="Spending reminder"
            value={form.budgetNote}
            hint="Set a spending limit with your AI provider."
            onChange={(e) => set({ budgetNote: e.target.value })}
          />
        </div>
      </details>
      {usage.data ? (
        <p className="k-hint" style={{ margin: 0 }}>
          This month on this device: {usage.data.calls} requests, about{" "}
          {usage.data.inputTokens.toLocaleString("en")} tokens in and{" "}
          {usage.data.outputTokens.toLocaleString("en")} out.
        </p>
      ) : null}
      {/* Apart at the bottom, so it isn't pressed by mistake next to Test. */}
      {st?.keySaved ? (
        <div className="ai-remove">
          <Button variant="ghost" onClick={() => clear.mutate()}>
            Remove key from this device
          </Button>
        </div>
      ) : null}
    </section>
  );
}
