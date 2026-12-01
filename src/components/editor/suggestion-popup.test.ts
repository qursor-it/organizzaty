import { describe, expect, it } from "vitest";
import { suggestionPopupPosition } from "./suggestion-popup";

const viewport = { width: 1000, height: 800 };
const popup = { width: 200, maxHeight: 256 };
const caret = (top: number, left = 100) => ({ top, bottom: top + 20, left }) as DOMRect;

describe("suggestionPopupPosition", () => {
  it.each([
    ["spazio sotto sufficiente → sotto il cursore", caret(100), { top: 124, left: 100 }],
    ["a fondo pagina → sopra il cursore", caret(700), { bottom: 104, left: 100 }],
    ["troppo a destra → rientra nel viewport", caret(100, 950), { top: 124, left: 792 }],
  ])("%s", (_label, rect, expected) => {
    expect(suggestionPopupPosition(rect, viewport, popup)).toEqual({ position: "fixed", ...expected });
  });

  it("senza rect il popup resta nascosto", () => {
    expect(suggestionPopupPosition(null, viewport, popup)).toMatchObject({ visibility: "hidden" });
  });
});
