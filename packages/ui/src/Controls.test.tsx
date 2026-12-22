import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Checkbox } from "./Checkbox.js";
import { Switch } from "./Switch.js";

describe("Switch", () => {
  it("a switch is named by its row and a tap anywhere on the row turns it", async () => {
    const user = userEvent.setup();
    const on = vi.fn();
    render(
      <label>
        Keys for answers
        <Switch checked={false} onCheckedChange={on} />
      </label>,
    );
    await user.click(screen.getByText("Keys for answers"));
    expect(on).toHaveBeenCalledWith(true);
    // It shows what the caller says, not what was tapped.
    expect(screen.getByRole("switch", { name: "Keys for answers" })).not.toBeChecked();
  });

  it("shows the state its caller keeps", async () => {
    const user = userEvent.setup();
    function Row() {
      const [on, setOn] = useState(false);
      return (
        <label>
          Sounds
          <Switch checked={on} onCheckedChange={setOn} />
        </label>
      );
    }
    render(<Row />);
    const s = screen.getByRole("switch", { name: "Sounds" });
    await user.click(s);
    expect(s).toBeChecked();
    await user.keyboard(" ");
    expect(s).not.toBeChecked();
  });

  it("a disabled switch stays in the tab order and does not turn", async () => {
    const user = userEvent.setup();
    const on = vi.fn();
    render(
      <label>
        <span className="k-control-label">Sounds</span>
        <span id="why">Turn on a Dutch voice first.</span>
        <Switch checked={false} onCheckedChange={on} disabled aria-describedby="why" id="s" />
      </label>,
    );
    const s = screen.getByRole("switch");
    expect(s).toHaveAttribute("aria-disabled", "true");
    expect(s).toHaveAttribute("id", "s");
    expect(s).toHaveAccessibleDescription("Turn on a Dutch voice first.");
    await user.tab();
    expect(s).toHaveFocus();
    await user.keyboard(" ");
    await user.click(s);
    await user.click(screen.getByText("Sounds"));
    expect(on).not.toHaveBeenCalled();
    expect(s).not.toBeChecked();
  });

  it("a busy switch says so", () => {
    const { container } = render(
      <label>
        Sounds
        <Switch checked onCheckedChange={() => {}} busy />
      </label>,
    );
    // The spinner adds nothing to the name.
    expect(screen.getByRole("switch", { name: "Sounds" })).toHaveAttribute("aria-busy", "true");
    expect(container.querySelector(".k-spinner")).toHaveAttribute("aria-hidden", "true");
  });

  it("a switch at rest is not busy or disabled", () => {
    const { container } = render(<Switch checked={false} onCheckedChange={() => {}} />);
    const s = screen.getByRole("switch");
    expect(s).not.toHaveAttribute("aria-busy");
    expect(s).not.toHaveAttribute("aria-disabled");
    expect(container.querySelector(".k-spinner")).toBeNull();
  });
});

describe("Checkbox", () => {
  it("a checkbox is a real checkbox named by its item", async () => {
    const user = userEvent.setup();
    function Row() {
      const [on, setOn] = useState(false);
      return (
        <Checkbox checked={on} onCheckedChange={setOn}>
          wonen
        </Checkbox>
      );
    }
    render(<Row />);
    const box = screen.getByRole("checkbox", { name: "wonen" });
    expect(box).toHaveClass("k-checkbox");
    await user.click(screen.getByText("wonen"));
    expect(box).toBeChecked();
    await user.click(box);
    expect(box).not.toBeChecked();
  });

  it("with no children the caller's label names it", () => {
    render(
      <label>
        wonen
        <Checkbox checked onCheckedChange={() => {}} />
      </label>,
    );
    expect(screen.getByRole("checkbox", { name: "wonen" })).toBeChecked();
    expect(document.querySelector("label label")).toBeNull();
  });

  it("a disabled checkbox stays in the tab order and does not change", async () => {
    const user = userEvent.setup();
    const on = vi.fn();
    render(
      <Checkbox checked={false} onCheckedChange={on} disabled>
        wonen
      </Checkbox>,
    );
    const box = screen.getByRole("checkbox", { name: "wonen" });
    expect(box).toHaveAttribute("aria-disabled", "true");
    await user.tab();
    expect(box).toHaveFocus();
    await user.click(screen.getByText("wonen"));
    expect(on).not.toHaveBeenCalled();
    expect(box).not.toBeChecked();
    // What dims is the control and this label, never a reason beside them.
    expect(screen.getByText("wonen")).toHaveClass("k-control-label");
  });
});
