import { describe, expect, it } from "vitest";
import { registrationSettingsSchema } from "@/modules/subscriptions/subscription.schema";
import { RegistrationClosedError } from "./registration.settings";

describe("registrationSettingsSchema", () => {
  it("accetta https con versione, e li normalizza", () => {
    expect(registrationSettingsSchema.parse({ termsUrl: " https://a.it/t ", termsVersion: " 1 " })).toEqual({
      termsUrl: "https://a.it/t",
      termsVersion: "1",
    });
  });

  it("vuoto diventa null, e l'indirizzo e la versione vanno in coppia", () => {
    expect(registrationSettingsSchema.parse({ privacyUrl: "", privacyVersion: " " })).toEqual({ privacyUrl: null, privacyVersion: null });
    expect(() => registrationSettingsSchema.parse({ termsUrl: "https://a.it/t", termsVersion: "" })).toThrow(/versione/i);
    expect(() => registrationSettingsSchema.parse({ termsUrl: "", termsVersion: "2" })).toThrow(/indirizzo/i);
    expect(() => registrationSettingsSchema.parse({ termsUrl: "https://a.it/t" })).toThrow(/versione/i);
  });

  it("rifiuta http, altri schemi e indirizzi con credenziali", () => {
    for (const url of ["http://a.it/t", "ftp://a.it/t", "javascript:alert(1)", "https://u:p@a.it/t", "a.it/t"]) {
      expect(() => registrationSettingsSchema.parse({ termsUrl: url, termsVersion: "1" }), url).toThrow();
    }
  });

  it("il tetto e' un intero da 1 a 1000", () => {
    expect(registrationSettingsSchema.parse({ registrationDailyCap: 1000 })).toEqual({ registrationDailyCap: 1000 });
    for (const cap of [0, -3, 1.5, 1001]) expect(() => registrationSettingsSchema.parse({ registrationDailyCap: cap }), String(cap)).toThrow();
  });

  it("rifiuta campi sconosciuti", () => {
    expect(() => registrationSettingsSchema.parse({ trialDays: 3 })).toThrow();
  });
});

describe("RegistrationClosedError", () => {
  it("ha un messaggio generico", () => {
    const e = new RegistrationClosedError();
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("RegistrationClosedError");
    expect(e.message).toBe("Registrazione non disponibile");
  });
});
