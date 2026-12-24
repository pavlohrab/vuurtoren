import { MINUTES_DEFAULT } from "@app/core";
import { Button, PageHead } from "@app/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { minutesStart } from "../../../minutesText.js";
import { useServices } from "../../../services/context.js";
import { MinutesSlider } from "../../settings/MinutesPerDay.js";
import type { StepProps } from "../unfinished.js";
import { NotSaved } from "./NotSaved.js";

/** The most minutes a day, asked once (decision 173). */
export function MinutesStep({ draft, set, next }: StepProps) {
  const services = useServices();
  const qc = useQueryClient();
  const minutes = draft.minutes ?? MINUTES_DEFAULT;
  const save = useMutation({
    mutationFn: () => services.saveSettings({ minutesPerDay: minutes }),
    onSuccess: async () => {
      set({ minutes });
      await qc.invalidateQueries({ queryKey: ["settings"] });
      next();
    },
  });
  return (
    <form
      className="ob-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!save.isPending) save.mutate();
      }}
    >
      <PageHead title="How many minutes a day do you want to study at most?" />
      <MinutesSlider
        value={minutes}
        start={minutesStart(draft.level ?? "A1")}
        label="Minutes a day, at most"
        onChange={(m) => set({ minutes: m })}
      />
      <NotSaved error={save.error} />
      <Button
        type="submit"
        variant="primary"
        size="lg"
        className="k-btn--block"
        disabled={save.isPending}
      >
        Continue
      </Button>
      <p className="ob-under">You can change this later in Settings → Cards and new words.</p>
    </form>
  );
}
