import { ArrowRight, CircleCheck } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { PRESETS, presetFor, type ProviderId } from "@app/ai";
import { Button, Input, Select, Spinner } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { AISettings as AISettingsData } from "../../services/aiTypes.js";
import { Fold } from "./Fold.js";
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
  /** The field of the key takes the focus from Save key and Remove, which go when they are done. */
  const keyField = useRef<HTMLDivElement>(null);
  const toKeyField = () => keyField.current?.querySelector("input")?.focus();
  const saveKey = useMutation({
    mutationFn: persist,
    // What the last test said was about another key.
    onMutate: (): void => test.reset(),
    onSuccess: toKeyField,
  });
  const test = useMutation({
    onMutate: (): void => saveKey.reset(),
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
    onSuccess: () => {
      forget();
      toKeyField();
    },
  });
  const unlockField = useRef<HTMLDivElement>(null);
  const unlock = useMutation({
    mutationFn: async () => {
      await services.unlockAI(unlockPass);
      setUnlockPass("");
      await refresh();
    },
    onMutate: (): void => forget(),
    onSuccess: toKeyField,
    onError: () => unlockField.current?.querySelector("input")?.focus(),
  });
  /** What was said was about the key, the lock or the provider from before. */
  const forget = (): void => {
    saveKey.reset();
    test.reset();
  };
  // The button is off while it tests, and loses the focus by that.
  const testButton = useRef<HTMLButtonElement>(null);
  const tested = useRef(false);
  useEffect(() => {
    if (tested.current && !test.isPending && document.activeElement === document.body)
      testButton.current?.focus();
    tested.current = test.isPending;
  }, [test.isPending]);

  if (!form) return null;
  const preset = presetFor(form.provider);
  const st = status.data;
  // "Other" may be a hosted service: its key is optional.
  const takesKey = preset.needsKey || st?.keySaved || preset.id === "custom";
  // A passphrase is saved only together with a key, so a saved key takes none until a new one is typed.
  const passphraseWaits = !!st?.keySaved && !key.trim();
  if (passphraseWaits && passphrase) setPassphrase("");
  const set = (patch: Partial<AISettingsData>) => setDraft({ ...form, ...patch });
  const pickProvider = (id: string) => {
    const p = presetFor(id as ProviderId);
    forget();
    set({ provider: p.id, baseUrl: p.baseUrl, model: p.defaultModel });
  };

  // The test result names what it tested and goes when that changes.
  const testedNow = test.isSuccess && testedFor === `${form.provider}|${form.model}` && !key.trim();
  // Anthropic's note is about the key, so it stands with the key.
  const noteAtKey = takesKey && preset.id === "anthropic";
  const calls = usage.data?.calls ?? 0;
  return (
    <section className="stack settings-ai" aria-label="AI settings">
      <SavedNote status={autosave.status} error={autosave.error} />
      <div style={{ maxWidth: 420 }}>
        <Select
          label="Provider"
          value={form.provider}
          options={PRESETS.map((p) => ({ value: p.id, label: p.label }))}
          onValueChange={pickProvider}
        />
      </div>
      {noteAtKey ? null : <p className="k-setting-line">{preset.note}</p>}
      {takesKey ? (
        <div ref={keyField}>
          <Input
            label="API key"
            type="password"
            autoComplete="off"
            value={key}
            placeholder={st?.keySaved ? "A key is saved on this device" : ""}
            hint={`The key stays on this device.${noteAtKey ? ` ${preset.note}` : ""}`}
            onChange={(e) => setKey(e.target.value)}
          />
        </div>
      ) : null}
      {st?.locked ? (
        <form
          className="row"
          style={{ alignItems: "flex-end" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (unlockPass && !unlock.isPending) unlock.mutate();
          }}
        >
          <div ref={unlockField}>
            <Input
              label="Unlock saved key"
              type="password"
              value={unlockPass}
              onChange={(e) => setUnlockPass(e.target.value)}
            />
          </div>
          <Button type="submit" busy={unlock.isPending} disabled={!unlockPass}>
            Unlock
          </Button>
        </form>
      ) : null}
      {unlock.isError ? (
        <span role="alert" className="error-text">
          {errorText(unlock.error)}
        </span>
      ) : null}
      <ModelPicker
        provider={form.provider}
        baseUrl={form.baseUrl}
        value={form.model}
        keyDraft={key}
        onChange={(model) => set({ model })}
      />
      <div className="row">
        {key.trim() ? (
          <Button variant="primary" onClick={() => saveKey.mutate()} busy={saveKey.isPending}>
            Save key
          </Button>
        ) : null}
        <Button
          ref={testButton}
          onClick={() => {
            setTestedFor(`${form.provider}|${form.model}`);
            test.mutate();
          }}
          busy={test.isPending}
        >
          {test.isPending ? <Spinner label="Testing" /> : null}
          Test connection
        </Button>
        {st?.keySaved ? (
          <button type="button" className="k-link k-link--sm" onClick={() => clear.mutate()}>
            Remove the key from this device <ArrowRight size={14} aria-hidden />
          </button>
        ) : null}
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
      {usage.data ? (
        <p className="k-setting-line">
          This month on this device: {calls.toLocaleString("en")}{" "}
          {calls === 1 ? "request" : "requests"}, about{" "}
          {usage.data.inputTokens.toLocaleString("en")} tokens in and{" "}
          {usage.data.outputTokens.toLocaleString("en")} out.
        </p>
      ) : null}
      {/* The rarely changed ones fold away. */}
      <Fold
        id="advanced"
        label="Advanced"
        hint="Provider address, key passphrase, spending reminder"
      >
        <div className="stack settings-stack">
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
              disabled={passphraseWaits}
              placeholder={passphraseWaits ? "A key is saved on this device" : ""}
              hint={
                passphraseWaits
                  ? "To lock the key with a passphrase, type the API key again first."
                  : "Encrypts the API key on this device. You type it once per session."
              }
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
      </Fold>
    </section>
  );
}
