import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import {
  canPickAccount,
  canPickCompanyAccount,
  canPickPersonalAccount,
  canUsePersonalFinance,
  ownsPersonalRecord,
} from "./personal-finance.permissions";

const io: AuthUser = { id: "u1", role: Role.member, isActive: true };
const collega: AuthUser = { id: "u2", role: Role.member, isActive: true };
const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };

describe("canUsePersonalFinance", () => {
  it("il default (tutti i ruoli 'write') abilita la feature", () => {
    expect(canUsePersonalFinance(io)).toBe(true);
    expect(canUsePersonalFinance(owner)).toBe(true);
  });

  it("l'owner può disattivare la feature a un utente", () => {
    expect(
      canUsePersonalFinance({ ...io, moduleAccess: { personal_finance: "none" } }),
    ).toBe(false);
    // "read" non basta: la pagina è di gestione, non di sola lettura.
    expect(
      canUsePersonalFinance({ ...io, moduleAccess: { personal_finance: "read" } }),
    ).toBe(false);
  });

  it("utente disattivato non accede", () => {
    expect(canUsePersonalFinance({ ...io, isActive: false })).toBe(false);
  });
});

describe("ownsPersonalRecord — privacy vera a livello di riga", () => {
  it("il proprietario accede al proprio record", () => {
    expect(ownsPersonalRecord(io, { userId: "u1" })).toBe(true);
  });

  it("un collega non accede al record altrui", () => {
    expect(ownsPersonalRecord(collega, { userId: "u1" })).toBe(false);
  });

  it("nemmeno l'owner accede al record di un altro: nessun bypass", () => {
    expect(ownsPersonalRecord(owner, { userId: "u1" })).toBe(false);
  });

  it("il permesso di modulo non c'entra: conta solo l'identità", () => {
    const conManage: AuthUser = {
      ...collega,
      moduleAccess: { personal_finance: "manage", money: "manage" },
    };
    expect(ownsPersonalRecord(conManage, { userId: "u1" })).toBe(false);
  });
});

describe("canPickAccount", () => {
  it("il proprio conto è sempre selezionabile, anche senza accesso ai soldi", () => {
    const senzaSoldi: AuthUser = { ...io, moduleAccess: { money: "none" } };
    expect(canPickAccount(senzaSoldi, { ownerUserId: "u1" })).toBe(true);
  });

  it("un conto altrui NON è selezionabile senza accesso al modulo soldi", () => {
    const senzaSoldi: AuthUser = { ...io, moduleAccess: { money: "none" } };
    expect(canPickAccount(senzaSoldi, { ownerUserId: "u2" })).toBe(false);
  });

  it("un conto aziendale (senza proprietario) richiede accesso ai soldi", () => {
    const senzaSoldi: AuthUser = { ...io, moduleAccess: { money: "none" } };
    expect(canPickAccount(senzaSoldi, { ownerUserId: null })).toBe(false);
    expect(canPickAccount({ ...io, moduleAccess: { money: "read" } }, { ownerUserId: null })).toBe(true);
  });

  it("chi già vede i saldi in /soldi può selezionare qualsiasi conto", () => {
    expect(canPickAccount(owner, { ownerUserId: "u2" })).toBe(true);
  });

  it("basta 'read' sui soldi: non serve 'manage'", () => {
    const soloLettura: AuthUser = { ...io, moduleAccess: { money: "read" } };
    expect(canPickAccount(soloLettura, { ownerUserId: "u2" })).toBe(true);
  });
});

describe("canPickPersonalAccount — slot PERSONALE: solo i propri conti", () => {
  it("il proprio conto è selezionabile", () => {
    expect(canPickPersonalAccount(io, { ownerUserId: "u1" })).toBe(true);
  });

  it("un conto aziendale non è selezionabile, nemmeno con accesso ai soldi", () => {
    const conMoney: AuthUser = { ...io, moduleAccess: { money: "manage" } };
    expect(canPickPersonalAccount(conMoney, { ownerUserId: null })).toBe(false);
  });

  it("il conto di un collega non è selezionabile, nemmeno con accesso ai soldi", () => {
    const conMoney: AuthUser = { ...io, moduleAccess: { money: "manage" } };
    expect(canPickPersonalAccount(conMoney, { ownerUserId: "u2" })).toBe(false);
  });
});

describe("canPickCompanyAccount — slot AZIENDALE: solo conti senza owner, con accesso money", () => {
  it("un conto aziendale è selezionabile con accesso 'read' ai soldi", () => {
    expect(
      canPickCompanyAccount({ ...io, moduleAccess: { money: "read" } }, { ownerUserId: null }),
    ).toBe(true);
  });

  it("un conto aziendale NON è selezionabile senza accesso ai soldi", () => {
    expect(canPickCompanyAccount(io, { ownerUserId: null })).toBe(false);
  });

  it("il proprio conto personale non è selezionabile come slot aziendale", () => {
    expect(
      canPickCompanyAccount({ ...io, moduleAccess: { money: "manage" } }, { ownerUserId: "u1" }),
    ).toBe(false);
  });
});
