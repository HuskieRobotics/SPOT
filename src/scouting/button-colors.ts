/**
 * A scouting button's colors (SC-14, NF-9, #444): its background, and a label easy to read on it.
 * The grid draws them (`src/components/scouting/scouting-grid.tsx`), and `config:check` warns
 * about a `textColor` that is hard to read, by the same rules.
 */
import { contrast, parseColor, readableOn, TEXT_CONTRAST } from "@/lib/color";

/** A button with no `color` of its own. */
export const DEFAULT_BUTTON_COLOR = "#707070";
/** v5's highlighted button (SC-32, SC-34). */
export const HIGHLIGHT_COLOR = "#2f5f77";

export interface ButtonColors {
  background: string;
  text: string;
}

/**
 * The configuration's `textColor`, or else black or white, whichever is easier to read on the
 * button. A highlighted button wears SPOT's highlight, so SPOT chooses its label's color too.
 * A `color` this can't read (`oklch()`, say) keeps v5's white label.
 */
export function buttonColors(
  button: { color?: string; textColor?: string },
  highlighted = false,
): ButtonColors {
  const background = highlighted ? HIGHLIGHT_COLOR : (button.color ?? DEFAULT_BUTTON_COLOR);
  if (button.textColor && !highlighted) return { background, text: button.textColor };
  const rgb = parseColor(background);
  return { background, text: rgb ? readableOn(rgb) : "#ffffff" };
}

/**
 * Why a button's label is hard to read, or null when it isn't: a `textColor` under 4.5:1 on its
 * `color`, or a color SPOT can't read and so can't choose a label for.
 */
export function labelProblem(button: {
  color?: string;
  textColor?: string;
}): { kind: "contrast"; ratio: number } | { kind: "unread"; color: string } | null {
  const background = button.color ?? DEFAULT_BUTTON_COLOR;
  const bg = parseColor(background);
  if (!button.textColor) return bg ? null : { kind: "unread", color: background };
  const text = parseColor(button.textColor);
  if (!bg) return { kind: "unread", color: background };
  if (!text) return { kind: "unread", color: button.textColor };
  const ratio = contrast(bg, text);
  return ratio < TEXT_CONTRAST ? { kind: "contrast", ratio } : null;
}
