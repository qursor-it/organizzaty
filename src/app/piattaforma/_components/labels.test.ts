import { describe, expect, it } from "vitest";
import { actionLabel, actionTone, savedStatusLabel, signupSourceLabel, sourceLabel } from "./labels";

describe("actionLabel", () => {
  it.each([
    ["account.erased", "Account anonimizzato"],
    ["member.left", "Membro uscito dall'azienda"],
    ["account.restore_left_without_owner", "Uscita ripristinata senza un titolare"],
    ["organization.import.completed", "Importazione dell'azienda completata"],
    ["organization.deleted", "Azienda cancellata"],
  ])("%s ha un'etichetta leggibile", (action, label) => {
    expect(actionLabel(action)).toBe(label);
  });

  it("un'azione sconosciuta resta col nome grezzo", () => {
    expect(actionLabel("altro.fatto")).toBe("altro.fatto");
  });
});

describe("actionTone", () => {
  it("assegna i toni del registro e ripiega sul neutro", () => {
    expect(actionTone("subscription.suspended")).toBe("danger");
    expect(actionTone("organization.created")).toBe("success");
    expect(actionTone("organization.self_registered")).toBe("success");
    expect(actionTone("subscription.trial_extended")).toBe("warning");
    expect(actionTone("plan.limits_changed")).toBe("info");
    expect(actionTone("totp.reset")).toBe("warning");
    expect(actionTone("invitation.resent")).toBe("neutral");
    expect(actionTone("sconosciuta")).toBe("neutral");
  });
});

describe("etichette dello stato salvato e dell'origine", () => {
  it("traducono i valori dell'enum e ripiegano sul grezzo", () => {
    expect(sourceLabel("manual")).toBe("Inserita a mano");
    expect(sourceLabel("altro")).toBe("altro");
    expect(savedStatusLabel("deleting")).toBe("In cancellazione");
    expect(savedStatusLabel("altro")).toBe("altro");
  });
});

describe("signupSourceLabel", () => {
  it("dice in chiaro come e' nata l'azienda e ripiega sul grezzo", () => {
    expect(signupSourceLabel("platform")).toBe("Pannello");
    expect(signupSourceLabel("self_registration")).toBe("Registrazione");
    expect(signupSourceLabel("altro")).toBe("altro");
  });
});

describe("tono delle azioni della registrazione", () => {
  it("la chiusura ha un tono esplicito, come lo spegnimento del supporto", () => {
    expect(actionTone("registration.closed")).toBe("danger");
    expect(actionTone("registration.closed")).toBe(actionTone("support.access_disabled"));
  });
});
