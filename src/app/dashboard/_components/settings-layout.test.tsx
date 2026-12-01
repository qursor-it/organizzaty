// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SettingsLayout, SettingsSection } from "./settings-layout";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function Page() {
  return (
    <SettingsLayout
      label="Sezioni"
      groups={[{ items: [{ id: "generale", label: "Generale" }, { id: "avanzate", label: "Avanzate" }] }]}
    >
      <SettingsSection id="generale" title="Generale">
        <p>contenuto generale</p>
      </SettingsSection>
      <SettingsSection id="avanzate" title="Avanzate">
        <div id="cancella-azienda">cancella</div>
      </SettingsSection>
    </SettingsLayout>
  );
}

const visible = (text: string) => !screen.getByText(text).closest("section")!.hidden;

describe("SettingsLayout", () => {
  it("una sezione alla volta: il clic sull'indice la apre e la scrive nell'hash", () => {
    render(<Page />);
    expect(visible("contenuto generale")).toBe(true);
    expect(visible("cancella")).toBe(false);

    // La voce compare due volte (chip mobile e colonna desktop): basta la prima.
    fireEvent.click(screen.getAllByRole("link", { name: "Avanzate" })[0]);

    expect(visible("cancella")).toBe(true);
    expect(visible("contenuto generale")).toBe(false);
    expect(window.location.hash).toBe("#avanzate");
  });

  it("un hash che punta a un elemento interno apre la sezione che lo contiene", async () => {
    window.history.replaceState(null, "", "/#cancella-azienda");
    await act(async () => {
      render(<Page />);
    });
    expect(visible("cancella")).toBe(true);
  });
});
