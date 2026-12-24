export interface RadioProps {
  /** The radios of one group share it, and the arrow keys move between them. */
  name: string;
  checked: boolean;
  onChange(): void;
}

/** A real radio button in our own drawing. The caller's own `<label>` names it. */
export function Radio({ name, checked, onChange }: RadioProps) {
  return (
    <input type="radio" className="k-radio" name={name} checked={checked} onChange={onChange} />
  );
}
