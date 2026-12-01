import { describe, expect, it } from "vitest";
import {
  availabilityLabel,
  isHighlightedSlot,
  missingOneVoteForAutoConfirm,
  proposalExpired,
  proposalListSubLabel,
  sortedSlots,
} from "./proposal-slot-status";

describe("missingOneVoteForAutoConfirm", () => {
  it.each<[string, Parameters<typeof missingOneVoteForAutoConfirm>, boolean]>([
    [
      "manca un solo invitato: vero",
      [{ status: "pending", invitedUserIds: ["u1", "u2"], externalSelectedSlotIds: [] }, { id: "s1", voterUserIds: ["u2"] }],
      true,
    ],
    [
      "mancano due invitati: falso",
      [{ status: "pending", invitedUserIds: ["u1", "u2", "u3"], externalSelectedSlotIds: [] }, { id: "s1", voterUserIds: ["u3"] }],
      false,
    ],
    [
      "già unanime (nessuno manca): falso",
      [{ status: "pending", invitedUserIds: ["u1"], externalSelectedSlotIds: [] }, { id: "s1", voterUserIds: ["u1"] }],
      false,
    ],
    [
      "nessun invitato taggato: falso (niente unanimità a cui riferirsi)",
      [{ status: "pending", invitedUserIds: [], externalSelectedSlotIds: [] }, { id: "s1", voterUserIds: [] }],
      false,
    ],
    [
      "proposta non pending: falso anche se manca un solo voto",
      [{ status: "confirmed", invitedUserIds: ["u1", "u2"], externalSelectedSlotIds: [] }, { id: "s1", voterUserIds: ["u2"] }],
      false,
    ],
  ])("%s", (_label, args, expected) => {
    expect(missingOneVoteForAutoConfirm(...args)).toBe(expected);
  });
});

describe("availabilityLabel", () => {
  it("con invitati: N di M sugli invitati, non sui voti totali", () => {
    const label = availabilityLabel(
      { status: "pending", invitedUserIds: ["u1", "u2"], externalSelectedSlotIds: [] },
      { id: "s1", voterUserIds: ["u1", "estraneo"] },
    );
    expect(label).toBe("1 di 2 interessati disponibili");
  });

  it("senza invitati ma con voti: conta i votanti", () => {
    const label = availabilityLabel(
      { status: "pending", invitedUserIds: [], externalSelectedSlotIds: [] },
      { id: "s1", voterUserIds: ["u1", "u2"] },
    );
    expect(label).toBe("2 disponibili");
  });

  it("senza invitati e senza voti: nessuna disponibilità interna", () => {
    const label = availabilityLabel(
      { status: "pending", invitedUserIds: [], externalSelectedSlotIds: [] },
      { id: "s1", voterUserIds: [] },
    );
    expect(label).toBe("Nessuna disponibilità interna");
  });
});

describe("isHighlightedSlot", () => {
  it("slot scelto dal destinatario esterno: evidenziato anche con meno voti", () => {
    const proposal = { status: "pending" as const, invitedUserIds: [], externalSelectedSlotIds: ["s2"] };
    const s1 = { id: "s1", voterUserIds: ["u1", "u2"] };
    const s2 = { id: "s2", voterUserIds: [] };
    expect(isHighlightedSlot(proposal, s2, [s1, s2])).toBe(true);
    expect(isHighlightedSlot(proposal, s1, [s1, s2])).toBe(false);
  });

  it("senza scelta esterna: evidenzia lo slot con più voti", () => {
    const proposal = { status: "pending" as const, invitedUserIds: [], externalSelectedSlotIds: [] };
    const s1 = { id: "s1", voterUserIds: ["u1"] };
    const s2 = { id: "s2", voterUserIds: ["u1", "u2"] };
    expect(isHighlightedSlot(proposal, s2, [s1, s2])).toBe(true);
    expect(isHighlightedSlot(proposal, s1, [s1, s2])).toBe(false);
  });

  it("nessun voto e nessuna scelta esterna: nessuno slot evidenziato", () => {
    const proposal = { status: "pending" as const, invitedUserIds: [], externalSelectedSlotIds: [] };
    const s1 = { id: "s1", voterUserIds: [] };
    expect(isHighlightedSlot(proposal, s1, [s1])).toBe(false);
  });
});

describe("proposalListSubLabel", () => {
  it("annullata: testo fisso, orari ignorati", () => {
    const label = proposalListSubLabel(
      { status: "cancelled" },
      [{ startAt: new Date("2026-09-08T10:00:00Z"), endAt: new Date("2026-09-08T11:00:00Z") }],
      undefined,
    );
    expect(label).toBe("Annullata");
  });

  it("confermata: giorno/ora dello slot vincente", () => {
    const confirmedSlot = { startAt: new Date("2026-09-12T08:00:00Z") };
    const label = proposalListSubLabel({ status: "confirmed" }, [], confirmedSlot);
    expect(label).toMatch(/^Confermata per /);
    expect(label).toContain("10:00"); // 08:00 UTC = 10:00 Rome (CEST)
  });

  it("pending, stesso giorno: un solo giorno nel range", () => {
    const label = proposalListSubLabel(
      { status: "pending" },
      [
        { startAt: new Date("2026-09-08T09:00:00Z"), endAt: new Date("2026-09-08T10:00:00Z") },
        { startAt: new Date("2026-09-08T14:00:00Z"), endAt: new Date("2026-09-08T15:00:00Z") },
      ],
      undefined,
    );
    expect(label).toBe("2 orari candidati · 8 settembre");
  });

  it("pending, giorni diversi: range 'primo – ultimo'", () => {
    const label = proposalListSubLabel(
      { status: "pending" },
      [
        { startAt: new Date("2026-09-10T09:00:00Z"), endAt: new Date("2026-09-10T10:00:00Z") },
        { startAt: new Date("2026-09-08T09:00:00Z"), endAt: new Date("2026-09-08T10:00:00Z") },
      ],
      undefined,
    );
    expect(label).toBe("2 orari candidati · 8 – 10 settembre");
  });
});

describe("sortedSlots", () => {
  it("ordina cronologicamente senza mutare l'array originale", () => {
    const early = { startAt: new Date("2026-09-01T09:00:00Z") };
    const late = { startAt: new Date("2026-09-02T09:00:00Z") };
    const input = [late, early];
    expect(sortedSlots(input)).toEqual([early, late]);
    expect(input).toEqual([late, early]);
  });
});

describe("proposalExpired", () => {
  const past = { endAt: new Date(Date.now() - 3_600_000) };
  const future = { endAt: new Date(Date.now() + 3_600_000) };

  it.each<[string, "pending" | "confirmed", { endAt: Date }[], boolean]>([
    ["pending con tutti gli orari passati", "pending", [past, past], true],
    ["pending con almeno un orario futuro", "pending", [past, future], false],
    ["non pending, mai scaduta", "confirmed", [past], false],
    ["pending senza orari, mai scaduta", "pending", [], false],
  ])("%s", (_label, status, slots, expected) => {
    expect(proposalExpired({ status, slots })).toBe(expected);
  });
});
