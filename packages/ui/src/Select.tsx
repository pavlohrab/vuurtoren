import * as RSelect from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "./cn.js";

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  /** Its choice is on the way: it keeps the focus, says so, and takes no other until then. */
  busy?: boolean;
  /** What the closed field reads, when that is shorter than the chosen option's label. */
  shown?: string;
  /** Set for the select of a setting row, which the row's label names. */
  "aria-labelledby"?: string;
  /** The full name, when the label on screen is a short form of it ("Mon", "Monday"). */
  "aria-label"?: string;
}

/** Accessible select (Radix) styled with tokens. */
export function Select({
  value,
  onValueChange,
  options,
  label,
  placeholder,
  disabled,
  busy = false,
  shown,
  "aria-labelledby": labelledBy,
  "aria-label": fullName,
}: SelectProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="k-field">
      {label ? (
        <label className="k-label" htmlFor={id}>
          {label}
        </label>
      ) : null}
      <RSelect.Root
        value={value}
        onValueChange={(v) => {
          if (!busy) onValueChange(v);
        }}
        open={open}
        onOpenChange={(o) => setOpen(o && !busy)}
        // A browser takes the focus from a list that is turned off.
        disabled={(disabled ?? false) && !busy}
      >
        <RSelect.Trigger
          id={id}
          aria-labelledby={labelledBy}
          aria-label={fullName}
          {...(busy ? { "aria-disabled": true, "aria-busy": true } : {})}
          className={cn("k-select-trigger", labelledBy && "k-select-trigger--row")}
        >
          <RSelect.Value {...(placeholder ? { placeholder } : {})}>{shown}</RSelect.Value>
          <RSelect.Icon>
            <ChevronDown size={16} />
          </RSelect.Icon>
        </RSelect.Trigger>
        <RSelect.Portal>
          <RSelect.Content
            className="k-select-content"
            data-rm-fade=""
            position="popper"
            sideOffset={4}
          >
            <RSelect.Viewport>
              {options.map((o) => (
                <RSelect.Item key={o.value} value={o.value} className="k-select-item">
                  <RSelect.ItemText>{o.label}</RSelect.ItemText>
                  <RSelect.ItemIndicator>
                    <Check size={14} />
                  </RSelect.ItemIndicator>
                </RSelect.Item>
              ))}
            </RSelect.Viewport>
          </RSelect.Content>
        </RSelect.Portal>
      </RSelect.Root>
    </div>
  );
}
