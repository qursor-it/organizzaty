import { describe, expect, it } from "vitest";
import { describeEmailError } from "./invitation-labels";

describe("describeEmailError", () => {
  it.each([
    ["ETIMEDOUT", "non ha risposto in tempo"],
    ["ECONNREFUSED", "non è raggiungibile"],
    ["EAUTH", "rifiutato l'accesso"],
    ["SMTP 550", "codice 550"],
    ["Invio email non configurato", "non è attivo"],
    ["APP_URL non impostata", "indirizzo dell'app"],
  ])("%s", (reason, atteso) => {
    expect(describeEmailError(reason)).toContain(atteso);
  });

  it("un motivo sconosciuto non mostra testo grezzo", () => {
    expect(describeEmailError("qualcosa di strano con password=x")).toBe("errore durante l'invio");
  });
});
