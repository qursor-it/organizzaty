import { describe, expect, it } from "vitest";
import { emailField, normalizeEmail } from "./email";

describe("normalizeEmail", () => {
  it("toglie gli spazi e porta tutto in minuscolo", () => {
    expect(normalizeEmail("  Mario.Rossi@Esempio.IT ")).toBe("mario.rossi@esempio.it");
  });

  it("e' idempotente", () => {
    const once = normalizeEmail(" Luisa@Rossi.it\n");
    expect(normalizeEmail(once)).toBe(once);
  });

  it("non tocca i caratteri che non sono lettere (il '_' resta un '_')", () => {
    expect(normalizeEmail("Mario_Rossi+Tag@x.it")).toBe("mario_rossi+tag@x.it");
  });
});

describe("emailField", () => {
  it("restituisce l'email canonica", () => {
    expect(emailField().parse("  Luisa@Rossi.IT ")).toBe("luisa@rossi.it");
  });

  it("rifiuta un indirizzo non valido col messaggio dato", () => {
    const result = emailField("Email non valida").safeParse("non-una-email");
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toBe("Email non valida");
  });

  it("rifiuta un valore che non e' una stringa", () => {
    expect(emailField().safeParse(undefined).success).toBe(false);
    expect(emailField().safeParse(42).success).toBe(false);
  });

  it("rifiuta oltre 254 caratteri", () => {
    expect(emailField().safeParse(`${"a".repeat(250)}@x.it`).success).toBe(false);
  });
});
