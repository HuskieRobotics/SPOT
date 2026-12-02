/**
 * NF-9 (#444): the colors of a scouting button's label. Without a `textColor`, SPOT draws it in
 * black or white, whichever is easier to read, and one of them always reaches WCAG AA's 4.5:1.
 */
import { describe, expect, it } from "vitest";
import { contrast, parseColor, readableOn, type Rgb } from "@/lib/color";
import {
  buttonColors,
  DEFAULT_BUTTON_COLOR,
  HIGHLIGHT_COLOR,
  labelProblem,
} from "@/scouting/button-colors";

describe("NF-9: reading a configuration's colors", () => {
  it("reads color codes, rgb(), hsl() and CSS's color names", () => {
    expect(parseColor("#ff4436")).toEqual([255, 68, 54]);
    expect(parseColor("#F80")).toEqual([255, 136, 0]);
    expect(parseColor("#ff880080")).toEqual([255, 136, 0]);
    expect(parseColor(" Orange ")).toEqual([255, 165, 0]);
    expect(parseColor("rebeccapurple")).toEqual([102, 51, 153]);
    expect(parseColor("rgb(255, 68, 54)")).toEqual([255, 68, 54]);
    expect(parseColor("rgba(100% 0% 0% / 0.5)")).toEqual([255, 0, 0]);
    expect(parseColor("hsl(120, 100%, 25%)")).toEqual([0, 128, 0]);
    expect(parseColor("hsl(0deg 0% 100%)")).toEqual([255, 255, 255]);
  });

  it("leaves what it can't read unread", () => {
    for (const css of ["oklch(0.7 0.1 200)", "transparent", "#ff44f", "reddish", ""])
      expect(parseColor(css), css).toBeNull();
  });

  it("measures contrast as WCAG does", () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrast([255, 255, 255], [255, 255, 255])).toBe(1);
    // White on 2026's orange, which most of its buttons used: 2.0:1.
    expect(contrast(parseColor("#ffa347")!, [255, 255, 255])).toBeCloseTo(1.98, 2);
  });

  it("black or white: one of them reaches 4.5:1 on every color", () => {
    let worst = 21;
    for (let i = 0; i < 4096; i++) {
      const rgb = [i >> 8, (i >> 4) & 15, i & 15].map((c) => c * 17) as Rgb;
      worst = Math.min(worst, contrast(rgb, parseColor(readableOn(rgb))!));
    }
    expect(worst).toBeGreaterThanOrEqual(4.5);
  });
});

describe("NF-9: a scouting button's label", () => {
  it("is black or white, whichever is easier to read, unless the configuration chose", () => {
    expect(buttonColors({ color: "#ffa347" })).toEqual({ background: "#ffa347", text: "#000000" });
    expect(buttonColors({ color: "#001f3f" })).toEqual({ background: "#001f3f", text: "#ffffff" });
    expect(buttonColors({})).toEqual({ background: DEFAULT_BUTTON_COLOR, text: "#ffffff" });
    expect(buttonColors({ color: "#ffa347", textColor: "#3a1f00" }).text).toBe("#3a1f00");
  });

  it("on a highlighted button, which wears SPOT's color, SPOT chooses", () => {
    expect(buttonColors({ color: "#ffa347", textColor: "#000000" }, true)).toEqual({
      background: HIGHLIGHT_COLOR,
      text: "#ffffff",
    });
  });

  it("keeps v5's white on a color SPOT can't read", () => {
    expect(buttonColors({ color: "oklch(0.7 0.1 200)" }).text).toBe("#ffffff");
  });

  it("is a problem only with a textColor under 4.5:1, or a color SPOT can't read", () => {
    expect(labelProblem({ color: "#ffa347" })).toBeNull();
    expect(labelProblem({ color: "#001f3f", textColor: "white" })).toBeNull();
    expect(labelProblem({ color: "#ffa347", textColor: "#ffffff" })).toEqual({
      kind: "contrast",
      ratio: expect.closeTo(1.98, 2),
    });
    expect(labelProblem({ textColor: "#000000" })).toEqual({
      kind: "contrast",
      ratio: expect.closeTo(4.24, 2),
    });
    expect(labelProblem({ color: "oklch(0.7 0.1 200)" })).toEqual({
      kind: "unread",
      color: "oklch(0.7 0.1 200)",
    });
    expect(labelProblem({ color: "#ffa347", textColor: "inky" })).toEqual({
      kind: "unread",
      color: "inky",
    });
  });
});
