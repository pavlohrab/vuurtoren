import { Button, type ButtonProps } from "./Button.js";
import { useArmed } from "./useArmed.js";

/**
 * A button that answers, grades or goes on. It counts a press only if the press starts more than
 * 100 ms after its screen has finished arriving: `arrivedAt` (a `performance.now()` time) plus
 * `wait`, the ms the screen takes to come in. A key on the focused button always counts.
 */
export function ArmedButton({
  arrivedAt,
  wait,
  onClick,
  onPointerDownCapture,
  ...rest
}: ButtonProps & { arrivedAt: number; wait: number }) {
  const armed = useArmed(arrivedAt + wait);
  return (
    <Button
      {...rest}
      onPointerDownCapture={(e) => {
        armed.onPointerDownCapture();
        onPointerDownCapture?.(e);
      }}
      onClick={(e) => {
        if (armed.take()) onClick?.(e);
        else e.preventDefault();
      }}
    />
  );
}
