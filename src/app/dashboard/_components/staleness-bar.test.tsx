// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { daysInColumn, showsStaleness, StalenessBar } from "./staleness-bar";

const GIORNO = 86_400_000;
const fermoDa = (giorni: number) => new Date(Date.now() - giorni * GIORNO);

/** La barra è l'unico elemento con il title "In colonna da…". */
function barra() {
  return screen.queryByTitle(/In colonna da/);
}

/** jsdom normalizza hsl() in rgb(): si guarda quale canale domina. */
function canali(el: HTMLElement): { r: number; g: number } {
  const [r, g] = el.style.backgroundColor.match(/\d+/g)!.map(Number);
  return { r, g };
}

describe("a chi si mostra", () => {
  it("solo alle priorità che meritano attenzione", () => {
    expect(showsStaleness("high")).toBe(true);
    expect(showsStaleness("urgent")).toBe(true);
    expect(showsStaleness("medium")).toBe(false);
    expect(showsStaleness("low")).toBe(false);
  });

  it("una priorità sconosciuta non accende la barra", () => {
    // Difensivo: un valore nuovo dell'enum non deve far ricomparire il rosso
    // ovunque finché non si decide esplicitamente che lo merita.
    expect(showsStaleness("")).toBe(false);
    expect(showsStaleness("qualcosa")).toBe(false);
  });

  it("su un task a priorità media non rende nulla, per quanto sia fermo", () => {
    render(<StalenessBar statusChangedAt={fermoDa(30)} priority="medium" />);
    expect(barra()).toBeNull();
  });

  it("su un task ad alta priorità la barra c'è", () => {
    render(<StalenessBar statusChangedAt={fermoDa(3)} priority="high" />);
    expect(barra()).not.toBeNull();
  });

  it("anche su urgente, che è più alta di alta", () => {
    render(<StalenessBar statusChangedAt={fermoDa(1)} priority="urgent" />);
    expect(barra()).not.toBeNull();
  });
});

describe("quanto è piena", () => {
  it("appena entrato: verde e larghezza minima visibile", () => {
    render(<StalenessBar statusChangedAt={new Date()} priority="high" />);
    const riempimento = barra()!.firstElementChild as HTMLElement;
    expect(riempimento.style.width).toBe("8%");
    const { r, g } = canali(riempimento);
    expect(g).toBeGreaterThan(r); // verde
  });

  it("oltre la soglia: piena e rossa, e non va oltre il 100%", () => {
    render(<StalenessBar statusChangedAt={fermoDa(40)} priority="urgent" />);
    const riempimento = barra()!.firstElementChild as HTMLElement;
    expect(riempimento.style.width).toBe("100%");
    const { r, g } = canali(riempimento);
    expect(r).toBeGreaterThan(g); // rosso
  });

  it("il titolo racconta da quanto è fermo", () => {
    render(<StalenessBar statusChangedAt={fermoDa(3)} priority="high" />);
    expect(screen.getByTitle("In colonna da 3 g")).toBeTruthy();
  });

  it("una data futura non produce giorni negativi", () => {
    render(
      <StalenessBar statusChangedAt={new Date(Date.now() + GIORNO)} priority="high" />,
    );
    expect(screen.getByTitle("In colonna da oggi")).toBeTruthy();
  });
});

describe("daysInColumn", () => {
  it("conta i giorni interi trascorsi", () => {
    expect(daysInColumn(fermoDa(0))).toBe(0);
    expect(daysInColumn(fermoDa(1))).toBe(1);
    expect(daysInColumn(fermoDa(9.5))).toBe(9);
  });

  it("accetta anche la data in forma di stringa (come arriva dalla board)", () => {
    expect(daysInColumn(fermoDa(2).toISOString())).toBe(2);
  });
});
