import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Button, Select } from "./index.js";

const options = [
  { value: "1", label: "One" },
  { value: "2", label: "Two" },
];

it("a button that works keeps the focus, says so and can't be used twice", () => {
  const press = vi.fn();
  const { rerender } = render(<Button onClick={press}>Find</Button>);
  const button = screen.getByRole("button", { name: "Find" });
  button.focus();
  // Off for another reason too: the focus stays for as long as it works.
  rerender(
    <Button onClick={press} busy disabled>
      Find
    </Button>,
  );
  expect(button).toHaveFocus();
  expect(button).not.toHaveAttribute("disabled");
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveAttribute("aria-busy", "true");
  fireEvent.click(button);
  expect(press).not.toHaveBeenCalled();
  rerender(<Button onClick={press}>Find</Button>);
  expect(button).toHaveFocus();
  expect(button).not.toHaveAttribute("aria-disabled");
  expect(button).not.toHaveAttribute("aria-busy");
  fireEvent.click(button);
  expect(press).toHaveBeenCalledTimes(1);
});

it("a form is not sent again while its button works", () => {
  const send = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
  render(
    <form onSubmit={send}>
      <Button type="submit" busy>
        Send
      </Button>
    </form>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(send).not.toHaveBeenCalled();
});

it("a button that is off for another reason is off", () => {
  render(<Button disabled>Find</Button>);
  expect(screen.getByRole("button", { name: "Find" })).toBeDisabled();
});

it("a list that works keeps the focus, says so and does not change", () => {
  const change = vi.fn();
  const list = (busy: boolean) => (
    <Select aria-label="Level" value="1" onValueChange={change} options={options} busy={busy} />
  );
  const { rerender } = render(list(false));
  const field = screen.getByRole("combobox", { name: "Level" });
  field.focus();
  rerender(list(true));
  expect(field).toHaveFocus();
  expect(field).not.toHaveAttribute("disabled");
  expect(field).toHaveAttribute("aria-disabled", "true");
  expect(field).toHaveAttribute("aria-busy", "true");
  // Enter opens a list and a letter chooses in a closed one.
  fireEvent.keyDown(field, { key: "Enter" });
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.keyDown(field, { key: "T" });
  expect(change).not.toHaveBeenCalled();
  rerender(list(false));
  fireEvent.keyDown(field, { key: "T" });
  expect(change).toHaveBeenCalledWith("2");
});
