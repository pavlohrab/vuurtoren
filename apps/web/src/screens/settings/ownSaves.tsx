/** What Reading and Sound and movement share: a save of one field, and a row with its switch. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { SettingRow, Switch } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { Settings } from "../../services/types.js";
import type { SaveStatus } from "./useAutosave.js";

/**
 * Each control saves only its own field, the moment it changes. While it is on its way the choice
 * shows; after a save that failed, the saved value does, and `save` says what went wrong.
 */
export function useOwnSaves() {
  const services = useServices();
  const qc = useQueryClient();
  const saved = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const [chosen, setChosen] = useState<Partial<Settings>>({});
  const [save, setSave] = useState<{ status: SaveStatus; error?: unknown }>({ status: "idle" });
  const last = useRef<{ [K in keyof Settings]?: number }>({});
  const count = useRef(0);
  const set = async (patch: Partial<Settings>) => {
    const mine = ++count.current;
    for (const k of Object.keys(patch) as (keyof Settings)[]) last.current[k] = mine;
    setChosen((c) => ({ ...c, ...patch }));
    setSave({ status: "saving" });
    try {
      await services.saveSettings(patch);
      setSave({ status: "saved" });
    } catch (error) {
      setSave({ status: "error", error });
    }
    await Promise.all(
      ["settings", "today", "review"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
    // A later choice of the same field stays until its own save is done.
    setChosen((c) => {
      const rest = { ...c };
      for (const k of Object.keys(patch) as (keyof Settings)[])
        if (last.current[k] === mine) delete rest[k];
      return rest;
    });
  };
  return { form: saved.data ? { ...saved.data, ...chosen } : null, set, save };
}

/** A setting that is on or off. A tap on the label turns it. */
export function SwitchRow({
  id,
  label,
  line,
  checked,
  onChange,
  disabled,
  why,
}: {
  id: string;
  label: ReactNode;
  line?: ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  /** The ids of what else says why it is off. */
  why?: string;
}) {
  const described = [line ? `${id}-line` : "", why].filter(Boolean).join(" ");
  return (
    <SettingRow
      htmlFor={id}
      label={label}
      line={line}
      control={
        <Switch
          id={id}
          checked={checked}
          onCheckedChange={onChange}
          disabled={disabled ?? false}
          {...(described ? { "aria-describedby": described } : {})}
        />
      }
    />
  );
}
