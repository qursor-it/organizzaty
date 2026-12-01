// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/modules/platform/platform.actions", () => ({ saveDeletionSettingsAction: vi.fn() }));

import { ImportSwitchCard } from "./import-forms";

afterEach(cleanup);

const hidden = (container: HTMLElement, name: string) => (container.querySelector(`input[name="${name}"]`) as HTMLInputElement).value;

describe("ImportSwitchCard", () => {
  it("spento: titolo, descrizione e bottone Accendi che invia enabled=true", () => {
    const { container } = render(<ImportSwitchCard enabled={false} />);
    expect(screen.getByText("Importazione di archivi")).toBeTruthy();
    expect(screen.getByText("spento")).toBeTruthy();
    expect(screen.getByText(/caricare un archivio di Organizzaty/)).toBeTruthy();
    expect(screen.getByText(/CORS e la lifecycle del bucket \(vedi DEPLOYMENT\)/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accendi" })).toBeTruthy();
    expect(hidden(container, "switch")).toBe("importEnabled");
    expect(hidden(container, "enabled")).toBe("true");
  });

  it("acceso: bottone Spegni che invia enabled=false", () => {
    const { container } = render(<ImportSwitchCard enabled />);
    expect(screen.getByText("acceso")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Spegni" })).toBeTruthy();
    expect(hidden(container, "enabled")).toBe("false");
  });
});
