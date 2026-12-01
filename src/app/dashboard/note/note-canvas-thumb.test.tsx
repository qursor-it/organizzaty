// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { CanvasThumb } from "./note-canvas-thumb";

afterEach(() => cleanup());

describe("CanvasThumb", () => {
  it("scena valida (array legacy di elementi) renderizza un <svg>", () => {
    const content = JSON.stringify([
      { id: "a", version: 1, versionNonce: 0, type: "rectangle", x: 0, y: 0, width: 100, height: 50 },
    ]);
    const { container } = render(<CanvasThumb content={content} />);
    expect(screen.getByRole("img", { name: "Anteprima canvas" })).toBeTruthy();
    expect(container.querySelector("svg")).toBeTruthy();
    expect(screen.queryByText("Canvas vuoto")).toBeNull();
  });

  it("JSON non valido mostra il fallback", () => {
    render(<CanvasThumb content="<p>non è JSON</p>" />);
    expect(screen.getByRole("img", { name: "Canvas vuoto" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Anteprima canvas" })).toBeNull();
  });

  it("scena con soli elementi isDeleted mostra il fallback (nessun elemento visibile)", () => {
    const content = JSON.stringify([
      { id: "a", version: 1, versionNonce: 0, type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: true },
    ]);
    render(<CanvasThumb content={content} />);
    expect(screen.getByRole("img", { name: "Canvas vuoto" })).toBeTruthy();
  });
});
