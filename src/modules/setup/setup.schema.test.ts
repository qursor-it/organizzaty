import { describe, expect, it } from "vitest";
import { setupSchema } from "./setup.schema";

const valid = { organizationName: "Studio Rossi", name: "Mario Rossi", email: "Mario@Example.com", password: "12345678" };

describe("setupSchema", () => {
  it("accetta un input valido e normalizza l'email in minuscolo", () => {
    const parsed = setupSchema.parse(valid);
    expect(parsed.email).toBe("mario@example.com");
  });

  it("rifiuta una password di 7 caratteri e accetta una di 8", () => {
    expect(setupSchema.safeParse({ ...valid, password: "1234567" }).success).toBe(false);
    expect(setupSchema.safeParse({ ...valid, password: "12345678" }).success).toBe(true);
  });

  it("rifiuta un'email non valida", () => {
    expect(setupSchema.safeParse({ ...valid, email: "non-una-email" }).success).toBe(false);
  });

  it("rifiuta un nome azienda vuoto o con indirizzi web", () => {
    expect(setupSchema.safeParse({ ...valid, organizationName: "   " }).success).toBe(false);
    expect(setupSchema.safeParse({ ...valid, organizationName: "Visita www.spam.it" }).success).toBe(false);
  });

  it("rifiuta un nome persona vuoto", () => {
    expect(setupSchema.safeParse({ ...valid, name: "" }).success).toBe(false);
  });
});
