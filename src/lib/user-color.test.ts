import { describe, it, expect } from "vitest";
import { initials, USER_COLOR_PALETTE, userAvatarStyle, userColor } from "./user-color";

describe("userColor", () => {
  it("la stessa persona ha sempre lo stesso colore", () => {
    // È il punto di tutto: l'avatar di una persona non deve cambiare colore
    // fra una pagina e l'altra, né fra una sessione e l'altra.
    expect(userColor("u1")).toBe(userColor("u1"));
    expect(userColor("cmrsdh6z7000evf7d")).toBe(userColor("cmrsdh6z7000evf7d"));
  });

  it("persone diverse tendono ad avere colori diversi", () => {
    const chiavi = Array.from({ length: 11 }, (_, i) => `utente-${i}`);
    const colori = new Set(chiavi.map(userColor));
    expect(colori.size).toBeGreaterThan(3);
  });

  it("il colore viene sempre dalla tavolozza", () => {
    for (const chiave of ["", "a", "Mario Rossi", "u-9999", "🙂"]) {
      expect(USER_COLOR_PALETTE).toContain(userColor(chiave));
    }
  });

  it("nessun indice negativo, nemmeno con hash che va in overflow", () => {
    // L'hash usa `| 0`: senza il valore assoluto l'indice potrebbe uscire
    // negativo e restituire undefined.
    for (let i = 0; i < 500; i++) {
      expect(userColor(`chiave-molto-lunga-numero-${i}`)).toBeTruthy();
    }
  });
});

describe("userAvatarStyle", () => {
  it("fondo tenue e testo nel colore pieno della persona", () => {
    const style = userAvatarStyle("u1")!;
    expect(style.color).toBe(userColor("u1"));
    expect(style.backgroundColor).toBe(`${userColor("u1")}33`);
  });
});

describe("initials", () => {
  it("prende l'iniziale di nome e cognome, maiuscole", () => {
    expect(initials("mario rossi")).toBe("MR");
    expect(initials("Anna")).toBe("A");
  });

  it("si ferma a due lettere anche con più nomi", () => {
    expect(initials("Maria Luisa De Filippi")).toBe("ML");
  });

  it("regge spazi multipli e stringhe vuote", () => {
    expect(initials("  Luca   Bianchi ")).toBe("LB");
    expect(initials("")).toBe("");
    expect(initials("   ")).toBe("");
  });
});
