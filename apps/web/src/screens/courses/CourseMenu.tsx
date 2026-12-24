import { type MenuItem, MenuButton } from "../library/MenuButton.js";

/** The menu of a course or of a unit in its outline; a phone's sheet has the name at its top. */
export function CourseMenu({
  title,
  label = `Menu of ${title}`,
  items,
}: {
  title: string;
  /** The button's name, when the title is not in it. */
  label?: string;
  items: MenuItem[];
}) {
  return <MenuButton label={label} title={<span dir="auto">{title}</span>} items={items} />;
}
