import { describe, expect, it } from "vitest";
import { registrationRequestSchema } from "./registration.schema";

const valid = { name: "Mario Rossi", email: "Mario@Rossi.it ", organizationName: "Acme S.r.l.", invoicingMode: "azienda", acceptTerms: "on" };
const parse = (over: Record<string, unknown>) => registrationRequestSchema.safeParse({ ...valid, ...over });

describe("registrationRequestSchema", () => {
  it("accetta una richiesta valida e normalizza email e spazi", () => {
    const r = parse({ name: "  Mario   Rossi " });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data).toMatchObject({ name: "Mario Rossi", email: "mario@rossi.it", organizationName: "Acme S.r.l.", invoicingMode: "azienda" });
    }
  });

  it.each(["Dott.ssa Maria Bianchi", "Rossi & Figli", "Caffè dell'Angolo"])("accetta il nome %s", (name) => {
    expect(parse({ name, organizationName: name }).success).toBe(true);
  });

  it.each([
    ["a capo", "Mario\nBcc: x@y.it"],
    ["ritorno a capo", "Mario\rRossi"],
    ["carattere di controllo", "Mario\u0007Rossi"],
    ["separatore di riga", "Mario Rossi"],
    ["carattere invisibile", "Mario‮Rossi"],
    ["indirizzo https", "Visita https://truffa.example"],
    ["indirizzo www", "www.truffa.example"],
    ["dominio nudo", "Compra su truffa.com"],
    ["email nel nome", "mario@truffa.it"],
    ["vuoto", "   "],
  ])("rifiuta un nome con %s", (_c, name) => {
    expect(parse({ name }).success).toBe(false);
    expect(parse({ organizationName: name }).success).toBe(false);
  });

  it("il nome persona arriva a 100 caratteri, non 101", () => {
    expect(parse({ name: "a".repeat(100) }).success).toBe(true);
    expect(parse({ name: "a".repeat(101) }).success).toBe(false);
  });

  it("l'azienda puo' avere 120 caratteri, non 121", () => {
    expect(parse({ organizationName: "a".repeat(120) }).success).toBe(true);
    expect(parse({ organizationName: "a".repeat(121) }).success).toBe(false);
  });

  it("la casella dei termini e' obbligatoria", () => {
    expect(parse({ acceptTerms: undefined }).success).toBe(false);
    expect(parse({ acceptTerms: "" }).success).toBe(false);
    expect(parse({ acceptTerms: false }).success).toBe(false);
    expect(parse({ acceptTerms: true }).success).toBe(true);
  });

  it("rifiuta email non valida e modalita' sconosciuta", () => {
    expect(parse({ email: "non-una-email" }).success).toBe(false);
    expect(parse({ invoicingMode: "altro" }).success).toBe(false);
    expect(parse({ name: 42 }).success).toBe(false);
  });
});
